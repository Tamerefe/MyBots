// Emotion detection with a signal + score system
// Uses emotionModel from intents data
//
// Matching works on a normalized form of both the message and the lexicon
// patterns: Turkish-aware lowercase, Turkish letters folded to ASCII
// (ç→c, ş→s, ğ→g, ı→i, ö→o, ü→u) and punctuation removed. This way
// "Çok üzgünüm", "cok uzgunum" and "ÇOK ÜZGÜNÜM" all hit the same pattern.
//
// Per message the detector returns the primary emotion plus details:
// a secondary emotion for mixed feelings, the top emotions, an intensity
// level and the words/signals that triggered the result.

// Display and classification data for every emotion label
export const EMOTION_INFO = {
  joy:         { emoji: '😊', tr: 'Mutluluk',      en: 'Joy',         color: '#10b981', valence: 'positive', arousal: 'medium' },
  gratitude:   { emoji: '🙏', tr: 'Minnet',        en: 'Gratitude',   color: '#34d399', valence: 'positive', arousal: 'low' },
  love:        { emoji: '🥰', tr: 'Sevgi',         en: 'Love',        color: '#ec4899', valence: 'positive', arousal: 'medium' },
  surprise:    { emoji: '😮', tr: 'Şaşkınlık',     en: 'Surprise',    color: '#eab308', valence: 'neutral',  arousal: 'high' },
  sadness:     { emoji: '😢', tr: 'Üzüntü',        en: 'Sadness',     color: '#3b82f6', valence: 'negative', arousal: 'low' },
  loneliness:  { emoji: '😔', tr: 'Yalnızlık',     en: 'Loneliness',  color: '#60a5fa', valence: 'negative', arousal: 'low' },
  anger:       { emoji: '😠', tr: 'Öfke',          en: 'Anger',       color: '#ef4444', valence: 'negative', arousal: 'high' },
  frustration: { emoji: '😤', tr: 'Bıkkınlık',     en: 'Frustration', color: '#e11d48', valence: 'negative', arousal: 'high' },
  anxiety:     { emoji: '😟', tr: 'Kaygı',         en: 'Anxiety',     color: '#f59e0b', valence: 'negative', arousal: 'high' },
  stress:      { emoji: '😣', tr: 'Stres',         en: 'Stress',      color: '#f97316', valence: 'negative', arousal: 'high' },
  tired:       { emoji: '😴', tr: 'Yorgunluk',     en: 'Tiredness',   color: '#6366f1', valence: 'neutral',  arousal: 'low' },
  boredom:     { emoji: '🥱', tr: 'Can sıkıntısı', en: 'Boredom',     color: '#94a3b8', valence: 'neutral',  arousal: 'low' },
  neutral:     { emoji: '😐', tr: 'Nötr',          en: 'Neutral',     color: '#6b7280', valence: 'neutral',  arousal: 'medium' }
};

export function getEmotionLabel(emotion, language = 'tr') {
  const info = EMOTION_INFO[emotion] || EMOTION_INFO.neutral;
  return language === 'en' ? info.en : info.tr;
}

// low < 0.35 ≤ medium < 0.65 ≤ high
export function getIntensityLevel(intensity) {
  if (!intensity || intensity < 0.35) return 'low';
  if (intensity < 0.65) return 'medium';
  return 'high';
}

const TR_FOLD = { 'ç': 'c', 'ş': 's', 'ğ': 'g', 'ı': 'i', 'ö': 'o', 'ü': 'u', 'â': 'a', 'î': 'i', 'û': 'u' };

// Common Turkish inflectional endings (already folded to ASCII) that may follow
// a lexicon pattern: past tense (-dı/-tı), reported (-mış), person (-ım, -sın, -ız),
// plural (-lar), copula (-dır) and short person markers (-m, -n, -k).
// Lets "berbat" match "berbattı", "üzgün" match "üzgündüm", "harika" match "harikaydı",
// while "yeter" does NOT match "yeterli" and "tamam" does NOT match "tamamen".
const TR_SUFFIX = '(?:y?[dt][iu]|y?m[iu]s|y?[iu]m|s[iu]n(?:[iu]z)?|y?[iu]z|l[ae]r|[dt][iu]r|k|m|n)';
const MAX_SUFFIXES = 3;

// Words that negate an emotion when they appear shortly BEFORE it
// ("hiç mutlu", "not happy", "don't feel good")
const PRE_NEGATION = /(?:^|\s)(?:hic|hicbir|asla|not|never|no|dont|doesnt|didnt|isnt|wasnt|arent|cant|cannot)(?:\s|$)/;
// Turkish negation comes AFTER the word: "mutlu değilim", "iyi değil"
const POST_NEGATION = /^\s*degil/;

// Contrast words split a message into clauses; the part after the contrast
// usually carries the real feeling: "yorgunum ama mutluyum" → mostly joy
const CONTRAST_SPLIT = /\s(?:ama|fakat|ancak|lakin|yine de|gene de|but|however|though|although)\s/;
const EARLY_CLAUSE_WEIGHT = 0.6;

const POSITIVE_EMOTIONS = ['joy', 'gratitude', 'love'];
const NEGATIVE_EMOTIONS = ['sadness', 'anger', 'anxiety', 'stress', 'frustration', 'tired', 'loneliness', 'boredom'];

// Normalize text for matching (also applied to lexicon patterns)
export function normalizeForEmotion(text) {
  if (!text) return '';
  return text
    .toLocaleLowerCase('tr-TR')
    .replace(/i\u0307/g, 'i')                  // stray combining dot
    .replace(/[çşğıöüâîû]/g, (c) => TR_FOLD[c])
    .replace(/[’'`´]/g, '')                    // "I'm" → "im", "don't" → "dont"
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function escapeRegex(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// Compile lexicon patterns once per emotion model
const compiledCache = new WeakMap();

function compileLexicon(emotionModel) {
  if (compiledCache.has(emotionModel)) return compiledCache.get(emotionModel);

  const compiled = (emotionModel.lexicon || [])
    .map((entry) => {
      const normalized = normalizeForEmotion(entry.pattern);
      if (!normalized) return null;
      const body = normalized.split(' ').map(escapeRegex).join('\\s+');
      const suffix = entry.exact ? '' : `${TR_SUFFIX}{0,${MAX_SUFFIXES}}`;
      // Unicode-aware word boundaries (JS \b only understands ASCII letters)
      const regex = new RegExp(`(?<![\\p{L}\\p{N}])${body}${suffix}(?![\\p{L}\\p{N}])`, 'gu');
      return { entry, regex };
    })
    .filter(Boolean);

  compiledCache.set(emotionModel, compiled);
  return compiled;
}

// Is the match at [start, end) negated?
function isNegated(text, start, end) {
  const before = text.slice(0, start).trim().split(' ').slice(-3).join(' ');
  const after = text.slice(end);
  return PRE_NEGATION.test(` ${before} `) || POST_NEGATION.test(after);
}

// Find lexicon hits: for each entry, whether it occurs un-negated and/or negated
function findLexiconHits(text, emotionModel) {
  const hits = [];
  for (const { entry, regex } of compileLexicon(emotionModel)) {
    regex.lastIndex = 0;
    let plain = false;
    let negated = false;
    for (const m of text.matchAll(regex)) {
      if (isNegated(text, m.index, m.index + m[0].length)) negated = true;
      else plain = true;
    }
    if (plain || negated) hits.push({ entry, plain, negated });
  }
  return hits;
}

function splitClauses(text) {
  return ` ${text} `.split(CONTRAST_SPLIT).map((c) => c.trim()).filter(Boolean);
}

// Score one clause: returns per-emotion scores and the triggers found
function scoreClause(clause, emotionModel) {
  const labels = emotionModel.labels;
  const scores = {};
  const triggers = [];
  let boost = 0;
  let damp = 0;

  const raise = (emotion, value) => {
    if (labels.includes(emotion) && value > (scores[emotion] || 0)) scores[emotion] = value;
  };

  for (const { entry, plain, negated } of findLexiconHits(clause, emotionModel)) {
    if (entry.scores.intensity_boost) {
      boost = Math.max(boost, entry.scores.intensity_boost);
      triggers.push({ text: entry.pattern, kind: 'boost' });
      continue;
    }
    if (entry.scores.intensity_damp) {
      damp = Math.max(damp, entry.scores.intensity_damp);
      triggers.push({ text: entry.pattern, kind: 'damp' });
      continue;
    }

    let used = false;
    for (const [emotion, score] of Object.entries(entry.scores)) {
      if (plain) {
        raise(emotion, score);
        used = true;
      } else if (negated) {
        // "mutlu değilim" → sadness, "üzgün değilim" → a little joy
        if (POSITIVE_EMOTIONS.includes(emotion)) { raise('sadness', score * 0.8); used = true; }
        else if (NEGATIVE_EMOTIONS.includes(emotion)) { raise('joy', score * 0.3); used = true; }
      }
    }
    if (used) {
      const top = Object.entries(entry.scores).sort((a, b) => b[1] - a[1])[0][0];
      triggers.push({ text: entry.pattern, kind: plain ? 'word' : 'negated', emotion: top });
    }
  }

  // Diminishers ("biraz") reduce, intensifiers ("çok") add
  for (const label of Object.keys(scores)) {
    if (scores[label] > 0) scores[label] *= 1 - damp;
  }
  amplify(scores, boost);

  return { scores, triggers };
}

// Drop duplicate triggers and ones contained in a longer trigger
// ("üzgün" inside "üzgünüm", "çok" inside "çok mutluyum", "❤" inside "❤️")
function dedupeTriggers(triggers) {
  const key = (t) => normalizeForEmotion(t.text) || t.text;
  const unique = [];
  for (const t of triggers) {
    if (!unique.some((u) => u.text === t.text && u.kind === t.kind)) unique.push(t);
  }
  const matchable = (t) => t.kind !== 'signal' && t.kind !== 'contrast';
  return unique.filter((t) => !matchable(t) || !unique.some((u) =>
    u !== t && matchable(u) && u.text.length > t.text.length && key(u).includes(key(t))
  ));
}

// Add an amplifier: fully to the strongest emotion, half to the others,
// so amplifiers make the feeling stronger without blurring which one it is
function amplify(scores, amount) {
  if (!amount) return;
  let top = null;
  for (const [label, score] of Object.entries(scores)) {
    if (label !== 'neutral' && score > 0 && (top === null || score > scores[top])) top = label;
  }
  for (const [label, score] of Object.entries(scores)) {
    if (label !== 'neutral' && score > 0) scores[label] = score + (label === top ? amount : amount * 0.5);
  }
}

function emptyResult(scores = {}) {
  return {
    primary_emotion: 'neutral',
    secondary_emotion: null,
    mixed: false,
    intensity: 0,
    intensity_level: 'low',
    confidence: 0.3,
    valence: 'neutral',
    arousal: 'medium',
    top_emotions: [],
    triggers: [],
    all_emotions: scores
  };
}

// Detect emotion from a single message using signal + score system
export function detectEmotionFromMessage(message, emotionModel) {
  if (!emotionModel) return emptyResult();

  const text = normalizeForEmotion(message);
  const original = message || '';
  const labels = emotionModel.labels;
  const signals = emotionModel.signals || {};

  const scores = {};
  for (const label of labels) scores[label] = 0;
  const triggers = [];

  // 1. Lexicon, clause by clause (earlier clauses before "ama/but" count less)
  const clauses = splitClauses(text);
  clauses.forEach((clause, i) => {
    const weight = i === clauses.length - 1 ? 1 : EARLY_CLAUSE_WEIGHT;
    const result = scoreClause(clause, emotionModel);
    for (const [emotion, score] of Object.entries(result.scores)) {
      scores[emotion] = Math.max(scores[emotion], score * weight);
    }
    triggers.push(...result.triggers);
  });
  if (clauses.length > 1) triggers.push({ text: 'ama / but', kind: 'contrast' });

  // 2. Emojis
  for (const [emoji, emojiScores] of Object.entries(signals.emojiMap || {})) {
    if (original.includes(emoji)) {
      for (const [emotion, score] of Object.entries(emojiScores)) {
        if (labels.includes(emotion)) scores[emotion] = Math.max(scores[emotion], score);
      }
      triggers.push({ text: emoji, kind: 'emoji' });
    }
  }

  const hasEvidence = labels.some((l) => l !== 'neutral' && scores[l] > 0);

  // 3. Amplifiers: they make an existing emotion stronger but never create one on
  //    their own (so "selam!!" or "NASA" is not read as anger).
  if (hasEvidence) {
    let amp = 0;

    for (const [punctuation, value] of Object.entries(signals.punctuationBoost || {})) {
      if (original.includes(punctuation) && value > amp) amp = value;
    }
    const exclamations = (original.match(/!/g) || []).length;
    if (exclamations > 1) amp += Math.min(0.2, exclamations * 0.05);
    if (amp > 0) triggers.push({ text: exclamations > 1 ? '!'.repeat(Math.min(exclamations, 3)) : '?!', kind: 'signal' });

    const letters = (original.match(/\p{L}/gu) || []).length;
    const upper = (original.match(/\p{Lu}/gu) || []).length;
    const capsWords = original.match(/(?<![\p{L}])\p{Lu}{3,}(?![\p{L}])/gu);
    if (letters > 5 && upper / letters > 0.6) {
      amp += 0.2;
      triggers.push({ text: 'BÜYÜK HARF', kind: 'signal' });
    } else if (capsWords) {
      amp += signals.capsBoost || 0.12;
      triggers.push({ text: capsWords[0], kind: 'signal' });
    }

    const repeated = original.match(/(\p{L})\1{2,}/gu);
    if (repeated) {
      amp += Math.min(0.3, repeated.length * 0.1);
      triggers.push({ text: repeated[0], kind: 'signal' });
    }

    amplify(scores, amp);

    // Many question marks make worry stronger (only if worry is already there)
    const questions = (original.match(/\?/g) || []).length;
    if (questions > 1) {
      for (const label of ['anxiety', 'stress']) {
        if (scores[label] > 0) scores[label] += Math.min(0.2, questions * 0.05);
      }
    }
  }

  // 4. Cap scores
  for (const label of labels) scores[label] = Math.min(1.0, scores[label] || 0);

  // 5. Rank emotions
  const ranked = Object.entries(scores)
    .filter(([, score]) => score > 0)
    .sort((a, b) => b[1] - a[1]);

  if (ranked.length === 0) return emptyResult(scores);

  const [primary, maxScore] = ranked[0];

  // Mixed feelings: a second emotion that is nearly as strong
  const second = ranked.find(([emotion]) => emotion !== primary && emotion !== 'neutral');
  const secondary = second && second[1] >= 0.25 && second[1] >= maxScore * 0.6 ? second[0] : null;

  // Confidence = how clearly the top emotion beats the runner-up × how strong
  // the evidence is. One clear 0.5 signal → 1.0; a tie → 0.4; a weak one → lower.
  const runnerUp = ranked.length > 1 ? ranked[1][1] : 0;
  const dominance = maxScore / (maxScore + runnerUp);       // 0.5 (tie) … 1 (alone)
  const strength = Math.min(1, maxScore / 0.5);
  const confidence = Math.max(0.1, Math.min(1, strength * (0.4 + 0.6 * (2 * dominance - 1))));

  const info = EMOTION_INFO[primary] || EMOTION_INFO.neutral;

  return {
    primary_emotion: primary,
    secondary_emotion: secondary,
    mixed: Boolean(secondary),
    intensity: Math.min(1.0, maxScore),
    intensity_level: getIntensityLevel(maxScore),
    confidence,
    valence: info.valence,
    arousal: info.arousal,
    top_emotions: ranked.slice(0, 3).map(([emotion, score]) => ({ emotion, score })),
    triggers: dedupeTriggers(triggers),
    all_emotions: scores
  };
}

const HISTORY_LENGTH = 10;

// EWMA (Exponentially Weighted Moving Average) for emotion smoothing
export function updateEmotionState(currentState, newEmotion, smoothing = 0.3) {
  // smoothing: weight of new emotion (0.3 = new emotion 30%, old state 70%)
  const historyEntry = { emotion: newEmotion.primary_emotion, intensity: newEmotion.intensity };

  if (!currentState || !currentState.primary_emotion) {
    return {
      primary_emotion: newEmotion.primary_emotion,
      secondary_emotion: newEmotion.secondary_emotion || null,
      intensity: newEmotion.intensity,
      intensity_level: getIntensityLevel(newEmotion.intensity),
      confidence: newEmotion.confidence,
      valence: newEmotion.valence,
      arousal: newEmotion.arousal,
      message_count: 1,
      trend: 'stable',
      stable_count: 0,
      sustained_count: newEmotion.primary_emotion === 'neutral' ? 0 : 1,
      history: [historyEntry]
    };
  }

  const isNeutralMessage = newEmotion.primary_emotion === 'neutral' || newEmotion.intensity === 0;

  // Switch emotion when the new one is clear and at least comparably strong
  let primaryEmotion = currentState.primary_emotion;
  let valence = currentState.valence;
  let arousal = currentState.arousal;
  const clearAndComparable = newEmotion.confidence >= 0.5 &&
    (newEmotion.intensity > currentState.intensity * 0.7 || primaryEmotion === 'neutral');
  const clearlyStronger = newEmotion.confidence >= 0.3 && newEmotion.intensity > currentState.intensity + 0.15;
  if (!isNeutralMessage && newEmotion.primary_emotion !== primaryEmotion && (clearAndComparable || clearlyStronger)) {
    primaryEmotion = newEmotion.primary_emotion;
    valence = newEmotion.valence;
    arousal = newEmotion.arousal;
  }
  const switched = primaryEmotion !== currentState.primary_emotion;

  let newIntensity;
  let newConfidence;
  if (switched) {
    // Switched to a new emotion: start from the new message's values
    newIntensity = newEmotion.intensity;
    newConfidence = newEmotion.confidence;
  } else {
    // Same emotion again: EWMA. Neutral or weaker other emotions let it fade.
    // A rising feeling is picked up faster than a fading one.
    const sameEmotion = newEmotion.primary_emotion === currentState.primary_emotion;
    const incoming = sameEmotion && !isNeutralMessage ? newEmotion.intensity : 0;
    const alpha = incoming > currentState.intensity ? Math.max(smoothing, 0.6) : smoothing;
    newIntensity = alpha * incoming + (1 - alpha) * currentState.intensity;
    newConfidence = smoothing * newEmotion.confidence + (1 - smoothing) * currentState.confidence;
  }

  // Secondary emotion: the mixed feeling of this message, or a different
  // emotion that showed up without replacing the main one
  let secondaryEmotion = null;
  if (!isNeutralMessage) {
    if (newEmotion.primary_emotion !== primaryEmotion) secondaryEmotion = newEmotion.primary_emotion;
    else if (newEmotion.secondary_emotion !== primaryEmotion) secondaryEmotion = newEmotion.secondary_emotion || null;
  }

  // Calm down to neutral when the feeling has faded away
  if (newIntensity < 0.12) {
    primaryEmotion = 'neutral';
    valence = 'neutral';
    arousal = 'medium';
    secondaryEmotion = null;
  }

  // Trend
  const intensityDiff = newIntensity - currentState.intensity;
  let trend = 'stable';
  let stableCount = currentState.stable_count || 0;
  if (!switched && intensityDiff > 0.15) {
    trend = 'increasing';
    stableCount = 0;
  } else if (!switched && intensityDiff < -0.15) {
    trend = 'decreasing';
    stableCount = 0;
  } else {
    stableCount += 1;
  }

  // How many messages in a row expressed the current main emotion
  const sustainedCount = primaryEmotion === 'neutral'
    ? 0
    : newEmotion.primary_emotion === primaryEmotion
      ? (switched ? 1 : (currentState.sustained_count || 0) + 1)
      : (currentState.sustained_count || 0);

  return {
    primary_emotion: primaryEmotion,
    secondary_emotion: secondaryEmotion,
    intensity: newIntensity,
    intensity_level: getIntensityLevel(newIntensity),
    confidence: newConfidence,
    valence,
    arousal,
    message_count: (currentState.message_count || 0) + 1,
    trend,
    stable_count: stableCount,
    sustained_count: sustainedCount,
    history: [...(currentState.history || []), historyEntry].slice(-HISTORY_LENGTH)
  };
}

// Generate check-in question based on emotion state
export function generateCheckInQuestion(emotionState, emotionModel) {
  if (!emotionState || !emotionModel) return null;
  
  const { primary_emotion, confidence, intensity } = emotionState;
  const thresholds = emotionModel.thresholds || {};
  const minConfidence = thresholds.minConfidenceToUse || 0.5;
  
  if (confidence < minConfidence) {
    return null; // Don't ask if confidence is low
  }
  
  const questions = {
    sadness: [
      "İstersen biraz anlat.",
      "Şu an en çok zorlayan kısım hangisi?",
      "Biraz daha açmak ister misin?",
      "Ne oldu, merak ettim."
    ],
    anger: [
      "Bunu kısa adımlarla mı ilerleyelim?",
      "Şu an en çok ne rahatsız ediyor?",
      "Biraz sakinleşmek ister misin?",
      "Ne oldu peki?"
    ],
    anxiety: [
      "Bunu adım adım mı çözelim?",
      "En çok endişelendiğin şey ne?",
      "Biraz daha açmak ister misin?",
      "İstersen konuşalım."
    ],
    stress: [
      "Bunu adım adım mı çözelim?",
      "En çok hangi kısım sıkıştırıyor?",
      "Biraz daha açmak ister misin?",
      "İstersen biraz anlat."
    ],
    tired: [
      "Yorulmuş görünüyorsun. Biraz dinlenmek ister misin?",
      "Ne oldu bugün?",
      "Biraz ara vermek ister misin?"
    ],
    confusion: [
      "Biraz daha açıklayabilir misin?",
      "Hangi kısım kafanı karıştırdı?",
      "Ne anlamadın, açıklayabilir miyim?"
    ],
    frustration: [
      "Bunu birlikte çözelim. En çok ne zorlayıcı?",
      "Şu an en çok ne rahatsız ediyor?",
      "Ne oldu, anlat bakalım."
    ],
    loneliness: [
      "Buradayım, konuşabiliriz.",
      "Son zamanlarda kendini yalnız mı hissediyorsun?",
      "Anlatmak ister misin?"
    ],
    boredom: [
      "Bir şeyler mi konuşalım?",
      "Ne yapmak istersin?",
      "Sana bir soru sorayım mı?"
    ]
  };
  
  const questionList = questions[primary_emotion] || questions.confusion;
  return questionList[Math.floor(Math.random() * questionList.length)];
}

// Generate emotion summary (soft, impression-like)
export function generateEmotionSummary(emotionState, emotionModel) {
  if (!emotionState || !emotionModel) return null;
  
  const { primary_emotion, intensity, confidence, message_count, stable_count } = emotionState;
  const thresholds = emotionModel.thresholds || {};
  const emotionSummary = emotionModel.emotionSummary || {};
  
  if (!emotionSummary.enabled) return null;
  
  const minIntensity = thresholds.minIntensityToSummarize || 0.65;
  const minConfidence = thresholds.minConfidenceToUse || 0.55;
  
  // Check if conditions are met
  if (confidence < minConfidence || intensity < minIntensity || message_count < 5) {
    return null;
  }
  
  // Check if trend is stable (3+ messages)
  if (stable_count < 3) {
    return null;
  }
  
  const templates = emotionSummary.templates || {};
  const summaryList = templates[primary_emotion];
  
  if (!summaryList || summaryList.length === 0) return null;
  
  return summaryList[Math.floor(Math.random() * summaryList.length)];
}

// Get suggested tone for bot response
export function getSuggestedTone(emotionState, emotionModel) {
  if (!emotionState || !emotionModel) return 'neutral';
  
  const { primary_emotion, intensity, valence } = emotionState;
  const thresholds = emotionModel.thresholds || {};
  const minIntensity = thresholds.minIntensityToAdaptTone || 0.35;
  
  if (intensity < minIntensity) {
    return 'neutral';
  }
  
  const toneMap = {
    sadness: 'empathetic',
    anger: 'calm',
    anxiety: 'calm',
    stress: 'calm',
    frustration: 'calm',
    tired: 'empathetic',
    confusion: 'calm',
    loneliness: 'empathetic',
    boredom: 'playful',
    surprise: 'curious',
    joy: 'energetic',
    gratitude: 'energetic',
    love: 'warm',
    neutral: 'neutral'
  };
  
  return toneMap[primary_emotion] || 'neutral';
}
