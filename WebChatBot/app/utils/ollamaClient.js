// OLLAMA API client for chat responses
// Analyzes conversation and generates responses using local LLM
// NOTE: This module runs CLIENT-SIDE only (browser)
// OLLAMA must be running on user's localhost:11434
// For production: Configure OLLAMA_ORIGINS environment variable in OLLAMA

import { EMOTION_INFO, getEmotionLabel, getIntensityLevel, normalizeForEmotion, detectEmotionFromMessage } from './emotionDetection';
import { intentsData } from '../data/intents';

const OLLAMA_API_URL = process.env.NEXT_PUBLIC_OLLAMA_URL || 'http://localhost:11434';
const OLLAMA_MODEL = process.env.NEXT_PUBLIC_OLLAMA_MODEL || 'qwen2.5:3b-instruct';

// Give up and use a fallback reply if OLLAMA does not answer in time
// (long enough for a slow first load of the model)
const OLLAMA_TIMEOUT_MS = 60000;

// Maximum context pairs (user+assistant) to keep conversation clean
// 2 pairs is enough for short chat context
const MAX_CONTEXT_PAIRS = 2;

// Consistent options for both streaming and non-streaming
const OLLAMA_OPTIONS = {
  temperature: 0.65,
  top_p: 0.9,
  repeat_penalty: 1.15,
  num_predict: 80,
  num_ctx: 1024,
  stop: [
    "\nKullanıcı:",
    "\nUser:",
    "\nAsistan:",
    "\nAssistant:",
    "Size nasıl yardımcı olabilirim",
    "Ne bilmek istersiniz",
    "Sorunuz nedir",
    "Nasıl yardımcı olabilirim",
    "How can I help you",
    "What would you like to know",
    "What's your question",
    "What is your question"
  ]
};

// Global meta patterns for post-processing (minimal, line-based removal)
const META_PATTERNS = [
  // Only the introducing sentence, and not a denial ("Ben bir bot değilim ki")
  /^Ben (Sofia|bir bot|bir yapay zeka)(?![^.!?\n]*değil)[^.!?\n]*[.!?]*/gmi,
  /^Kurallarım.*$/gmi,
  /^Ne yazmalıyım.*$/gmi,
  /^Size nasıl yardımcı olabilirim\??$/gmi,
];

// Remove only problematic non-Latin characters (Chinese, Arabic)
function cleanLanguage(text) {
  if (!text) return '';
  return text
    .replace(/[\u4E00-\u9FFF\u3400-\u4DBF]/g, '') // CJK
    .replace(/[\u0600-\u06FF]/g, '')              // Arabic
    .replace(/[^\S\n]+/g, ' ')                    // Keep line breaks: META_PATTERNS work line by line
    .trim();
}

// ---------------------------------------------------------------------------
// Slot extraction (user's name)
// ---------------------------------------------------------------------------

// A name: letters only (Unicode, so Ayşe / Çağrı / Ömer work), optional ' or -
const NAME = String.raw`(\p{L}[\p{L}'’-]{1,29})`;
// Keyword must start a word ("adım" inside "sadım" must not match)
const WB = String.raw`(?<![\p{L}\p{N}])`;

// Reliable phrasings: the next word is the name unless it is a common word
// ("benim adım ne?", "call me later")
const STRONG_NAME_PATTERNS = [
  new RegExp(`${WB}benim\\s+ad[ıi]m\\s+${NAME}`, 'iu'),          // Benim adım Ayşe
  new RegExp(`(?:^|[.!?,]\\s*)ad[ıi]m\\s+${NAME}`, 'iu'),        // Adım Ali (cümle başında)
  new RegExp(`${WB}[iİ]sm[ıi]m\\s+${NAME}`, 'iu'),                // İsmim Can (JS "i" bayragi İ harfini i saymaz)
  new RegExp(`${WB}bana\\s+${NAME}\\s+(?:de|diyebilirsin|diye\\s+seslen)(?!\\p{L})`, 'iu'), // Bana Ece de
  new RegExp(`${WB}my\\s+name(?:\\s+is|['’]s)\\s+${NAME}`, 'iu'), // My name is John
  new RegExp(`${WB}call\\s+me\\s+${NAME}`, 'iu'),                // Call me John
];

// Ambiguous phrasings: "ben yorgunum" / "I'm tired" are not introductions,
// so the word after them is checked before it is taken as a name
const WEAK_NAME_PATTERNS = [
  new RegExp(`${WB}ben\\s+${NAME}`, 'iu'),                       // Ben Ali
  new RegExp(`${WB}i(?:['’]m|\\s+am)\\s+${NAME}`, 'iu'),          // I'm John
];

// Common words that follow these phrasings without being a name
const NOT_A_NAME = new Set([
  // Turkish
  'de', 'da', 'ki', 'mi', 'mı', 'mu', 'mü', 'bu', 'şu', 'o', 'bir', 'çok', 'pek', 'hiç', 'hep', 'en',
  'daha', 'artık', 'sadece', 'zaten', 'yine', 'hala', 'hâlâ', 'gerçekten', 'biraz', 'bile',
  'iyi', 'kötü', 'ne', 'neden', 'niye', 'nasıl', 'nerede', 'şimdi', 'bugün', 'yarın', 'dün',
  'burada', 'orada', 'evde', 'işte', 'okulda', 'seni', 'sana', 'senin', 'onu', 'ona', 'bunu',
  'buna', 'bunları', 'herkes', 'hiçbir', 'kendimi', 'kendim', 'aslında', 'galiba', 'sanırım',
  'öyle', 'böyle', 'tamam', 'evet', 'hayır', 'bence', 'sence',
  'adım', 'ismim', 'kim', 'kimdi', 'neydi', 'hangi', 'var', 'yok', 'değil', 'önemli', 'gizli',
  'söyle', 'söylemem', 'unuttum', 'göre', 'şey', 'yardım', 'karşı', 'doğru', 'türk', 'türküm',
  // English
  'a', 'an', 'the', 'so', 'very', 'really', 'not', 'just', 'also', 'still', 'here', 'there',
  'back', 'fine', 'ok', 'okay', 'good', 'great', 'bad', 'sad', 'happy', 'tired', 'sorry', 'glad',
  'sure', 'from', 'in', 'at', 'on', 'with', 'about', 'going', 'feeling', 'trying', 'doing',
  'gonna', 'kinda', 'pretty', 'too', 'always', 'never', 'alone', 'lonely', 'bored', 'angry',
  'scared', 'afraid', 'worried', 'excited', 'stressed', 'busy', 'done', 'home', 'new', 'only',
  'what', 'who', 'when', 'if', 'later', 'now', 'again', 'maybe', 'please', 'tomorrow', 'soon',
  'it', 'that', 'this', 'your', 'my', 'unknown', 'important', 'secret', 'hard',
  'turkish', 'english', 'american', 'british', 'german', 'french',
]);

// Turkish personal endings ("yorgun-um", "mutlu-yum", "iyi-yim", "üzgün-üz") and
// English -ing/-ed/-ly words: typical for "ben X" / "I'm X" sentences that are not names
const VERB_OR_STATE = /(?:y?[ıiuü]m|[ıiuü]z|ing|ed|ly)$/iu;

function isCommonWord(word) {
  return NOT_A_NAME.has(word.toLocaleLowerCase('tr-TR')) || NOT_A_NAME.has(word.toLowerCase());
}

function isPlausibleName(word, rest, language) {
  const lower = word.toLocaleLowerCase('tr-TR');
  if (isCommonWord(word)) return false;

  // Turkish case endings: "Türkiye'de", "İstanbul'dayım" are places, not names
  if (language !== 'en' && /['’]/.test(word)) return false;

  // A word that carries an emotion ("üzgünüm", "Mutlu", "sad") is a feeling, not a name
  const emotion = detectEmotionFromMessage(word, intentsData.emotionModel);
  if (emotion.primary_emotion !== 'neutral') return false;

  // Capitalized in the original message ("ben Ali", "I'm John"): trust it
  const isCapitalized = word[0] !== word[0].toLocaleLowerCase('tr-TR');
  if (isCapitalized) return true;

  // Lowercase: only when nothing else follows in the sentence ("merhaba ben ece",
  // but not "ben kahve seviyorum"), and not a verb/state ("ben yorgunum")
  return /^\s*(?:$|[.,!?])/.test(rest) && !VERB_OR_STATE.test(lower);
}

function formatName(word, language) {
  const locale = language === 'en' ? 'en-US' : 'tr-TR'; // tr: "ilknur" -> "İlknur"
  return word.charAt(0).toLocaleUpperCase(locale) + word.slice(1).toLocaleLowerCase(locale);
}

// Extract slots (name, etc.) from user message
export function extractSlots(message, language = 'tr') {
  const slots = {};
  const text = message || '';

  for (const pattern of STRONG_NAME_PATTERNS) {
    const match = text.match(pattern);
    if (match && !isCommonWord(match[1])) {
      // "Benim adım Ali'dir" -> "Ali" (but keep O'Brien in English)
      const name = language === 'en' ? match[1] : match[1].split(/['’]/)[0];
      slots.name = formatName(name, language);
      return slots;
    }
  }

  for (const pattern of WEAK_NAME_PATTERNS) {
    const match = text.match(pattern);
    if (match && isPlausibleName(match[1], text.slice(match.index + match[0].length), language)) {
      slots.name = formatName(match[1], language);
      return slots;
    }
  }

  return slots;
}

// Clean text for context (remove role labels and normalize whitespace)
function cleanForContext(text) {
  return (text || '')
    .replace(/^(Asistan|Assistant|User|Kullanıcı)\s*:\s*/gmi, '') // Remove role labels
    .replace(/\s+/g, ' ')                    // Normalize whitespace
    .trim();
}

// Post-process bot reply to remove meta content
function postProcessReply(text, language = 'tr') {
  let t = (text || '').trim();

  // FIRST: Remove non-Turkish/English characters
  t = cleanLanguage(t);

  // SECOND: Remove assistant phrases (strict filter - both Turkish and English)
  t = t.replace(/(Size nasıl yardımcı olabilirim\??|Ne bilmek istersiniz\??|Sorunuz nedir\??|Nasıl yardımcı olabilirim\??|How can I help( you)?\??|What would you like to know\??|What's your question\??)/gi, '').trim();

  // Remove common meta/system patterns (using global patterns)
  for (const pattern of META_PATTERNS) {
    t = t.replace(pattern, '').trim();
  }

  // Remove role confusion
  // (only role labels such as "Sen:" - a sentence like "Sen çok güçlüsün" must stay intact)
  t = t.replace(/^\s*(Sen|Kullanıcı|Asistan|User|Assistant)\s*:\s*/gmi, '').trim();

  // Remove multiple spaces
  t = t.replace(/\s+/g, ' ').trim();

  // If nothing left or too short, return fallback (language specific)
  if (!t || t.length < 3) {
    return language === 'en'
      ? "Hmm, interesting."
      : "Hmm, ilginç.";
  }

  // Don't limit sentences if response is already short
  if (t.length < 120) {
    return t;
  }

  // Limit to first 2-3 sentences for longer responses
  const sentences = t.split(/(?<=[.!?])\s+/);
  const result = sentences.slice(0, 3).join(' ').trim();

  return result || text;
}

// Preload model on app start (warmup)
// This loads the model into RAM so first request is faster
export async function preloadOllamaModel() {
  try {
    // Send minimal request to preload model into RAM
    const response = await fetch(`${OLLAMA_API_URL}/api/chat`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: OLLAMA_MODEL,
        messages: [
          { role: 'system', content: 'Reply with a single dot.' },
          { role: 'user', content: 'hi' }
        ],
        stream: false,
        keep_alive: "10m", // Keep model for 10 minutes
        options: {
          temperature: 0.0,
          num_predict: 1,
        }
      }),
    });

    if (response.ok) {
      const data = await response.json();
      console.log(`OLLAMA model ${OLLAMA_MODEL} preloaded and kept in RAM`);
      return true;
    }
    return false;
  } catch (error) {
    // Silently fail - OLLAMA might not be running
    // This is expected if OLLAMA is not available
    return false;
  }
}

// Tone guidance per detected emotion (only used when detection is confident enough)
const EMOTION_TONE = {
  en: {
    sadness: 'Be warm and gentle, show you understand.',
    loneliness: 'Be warm and present, make them feel they are not alone.',
    anger: 'Stay calm and understanding, do not argue or lecture.',
    anxiety: 'Be reassuring and calm.',
    stress: 'Be calm and supportive, keep it light and simple.',
    frustration: 'Be patient and understanding.',
    tired: 'Be soft and low-key.',
    boredom: 'Be playful, bring up something fun or interesting.',
    surprise: 'React with curiosity, ask what happened.',
    joy: 'Share their good mood with some energy.',
    love: 'Respond warmly and sweetly, but keep it natural.',
    gratitude: 'Accept the thanks warmly.'
  },
  tr: {
    sadness: 'Sıcak ve nazik ol, onu anladığını hissettir.',
    loneliness: 'Sıcak ve yakın ol, yalnız olmadığını hissettir.',
    anger: 'Sakin ve anlayışlı ol, tartışma ya da nasihat etme.',
    anxiety: 'Sakin ve güven verici ol.',
    stress: 'Sakin ve destekleyici ol, sade konuş.',
    frustration: 'Sabırlı ve anlayışlı ol.',
    tired: 'Yumuşak ve sakin konuş.',
    boredom: 'Eğlenceli ol, ilginç ya da keyifli bir şey aç.',
    surprise: 'Merakla karşılık ver, ne olduğunu sor.',
    joy: 'Onun neşesine enerjiyle eşlik et.',
    love: 'Sıcak ve tatlı karşılık ver, ama doğal kal.',
    gratitude: 'Teşekkürü içtenlikle karşıla.'
  }
};

// Turkish "da/de" follows vowel harmony: "öfke de", "yalnızlık da"
function daDe(word) {
  const vowels = word.toLocaleLowerCase('tr-TR').match(/[aıoueiöü]/g);
  const last = vowels ? vowels[vowels.length - 1] : 'a';
  return 'aıou'.includes(last) ? 'da' : 'de';
}

const EMOTION_TEXT = {
  en: {
    level: { low: 'slightly', medium: 'noticeably', high: 'strongly' },
    mood: (level, label) => `The user seems ${level} in a state of ${label.toLowerCase()}.`,
    mixed: (label) => `There is also some ${label.toLowerCase()} mixed in.`,
    increasing: 'This feeling has been getting stronger.',
    decreasing: 'This feeling is easing off.',
    sustained: 'They have felt this way for several messages.',
    careful: 'Take it seriously, no jokes about it.',
    subtle: "Don't mention that you noticed this, just let it shape your tone."
  },
  tr: {
    level: { low: 'hafif', medium: 'belirgin', high: 'yoğun' },
    mood: (level, label) => `Kullanıcıda ${level} bir ${label.toLocaleLowerCase('tr-TR')} hissi var.`,
    mixed: (label) => `Buna biraz ${label.toLocaleLowerCase('tr-TR')} ${daDe(label)} eşlik ediyor.`,
    increasing: 'Bu his son mesajlarda artıyor.',
    decreasing: 'Bu his yavaş yavaş azalıyor.',
    sustained: 'Birkaç mesajdır böyle hissediyor.',
    careful: 'Konuyu ciddiye al, şakaya vurma.',
    subtle: 'Bunu fark ettiğini söyleme, sadece üslubuna yansıt.'
  }
};

export function buildEmotionHint(emotionState, language = 'tr') {
  if (!emotionState || emotionState.primary_emotion === 'neutral') return '';
  if ((emotionState.confidence ?? 0) < 0.5 || (emotionState.intensity ?? 0) < 0.3) return '';

  const lang = language === 'en' ? 'en' : 'tr';
  const text = EMOTION_TEXT[lang];
  const emotion = emotionState.primary_emotion;
  const tone = EMOTION_TONE[lang][emotion];
  if (!tone) return '';

  const level = getIntensityLevel(emotionState.intensity);
  const parts = [text.mood(text.level[level], getEmotionLabel(emotion, lang)), tone];

  const secondary = emotionState.secondary_emotion;
  if (secondary && secondary !== 'neutral' && secondary !== emotion) {
    parts.push(text.mixed(getEmotionLabel(secondary, lang)));
  }

  if (emotionState.trend === 'increasing') parts.push(text.increasing);
  else if (emotionState.trend === 'decreasing') parts.push(text.decreasing);
  if ((emotionState.sustained_count || 0) >= 3) parts.push(text.sustained);

  if (level === 'high' && EMOTION_INFO[emotion]?.valence === 'negative') parts.push(text.careful);

  parts.push(text.subtle);
  return parts.join(' ');
}

// Build conversation context for OLLAMA
export function buildConversationContext(chatHistory, emotionState, conversationState, language = 'tr') {
  const context = [];

  // Add system prompt - language specific
  let systemPrompt = '';

  if (language === 'en') {
    systemPrompt = `You're Sofia, a casual chat friend.
Rules:
- Only English.
- Reply in 1–2 short sentences.
- NEVER use assistant phrases: "How can I help?", "What do you need?", "Any questions?".
- You DON'T have to ask questions in every reply. Make statements, share thoughts, react naturally.
- If user is brief, be brief too.
- Talk like a friend texting, not a helper bot.`;
  } else {
    systemPrompt = `Sen Dilara'sın, sohbet eden bir arkadaşsın.
Kurallar:
- Sadece Türkçe.
- 1–2 kısa cümle.
- ASLA asistan gibi konuşma: "Nasıl yardımcı olabilirim?", "Ne istersiniz?", "Sorunuz var mı?".
- Her cevabın sonunda soru sormak ZORUNDA DEĞİLSİN. Yorum yap, düşünceni söyle, doğal tepki ver.
- Kullanıcı kısaysa sen de kısa ol.
- Arkadaşça mesajlaşır gibi konuş, yardımcı bot gibi değil.`;
  }

  // Add user's name if available
  if (conversationState.slots && conversationState.slots.name) {
    if (language === 'en') {
      systemPrompt += ` User's name is ${conversationState.slots.name}.`;
    } else {
      systemPrompt += ` Kullanıcının adı ${conversationState.slots.name}.`;
    }
  }

  // Tell the model how the user seems to feel, so the reply adapts its tone
  const emotionHint = buildEmotionHint(emotionState, language);
  if (emotionHint) {
    systemPrompt += `\n${emotionHint}`;
  }

  context.push({ role: 'system', content: systemPrompt });

  // Add conversation history - keep last N pairs (user+assistant) for balance
  // Build pairs correctly: find user, then find following assistant (the response)
  const pairs = [];

  for (let i = chatHistory.length - 1; i >= 0 && pairs.length < MAX_CONTEXT_PAIRS; i--) {
    const msg = chatHistory[i];

    if (msg.type === 'user') {
      const userMsg = cleanForContext(msg.message);
      if (!userMsg) continue;

      // Find the assistant message right AFTER this user message (the bot's response)
      let assistantMsg = null;
      for (let j = i + 1; j < chatHistory.length; j++) {
        if (chatHistory[j].type === 'bot') {
          const cleaned = cleanForContext(chatHistory[j].message);
          // Skip repetitive fallback messages
          if (cleaned && !cleaned.match(/^(Anladım\.?\s*Size nasıl|Anladım\.?\s*Nasıl)/i)) {
            assistantMsg = cleaned;
            break;
          }
        }
      }

      // Add complete pair (user + assistant)
      if (assistantMsg) {
        pairs.unshift({ user: userMsg, assistant: assistantMsg });
      }
    }
  }

  // Add pairs to context in chronological order
  for (const pair of pairs) {
    context.push({ role: 'user', content: pair.user });
    context.push({ role: 'assistant', content: pair.assistant });
  }

  return context;
}

// Get response from OLLAMA
export async function getOllamaResponse(userMessage, chatHistory, emotionState, conversationState, language = 'tr') {
  try {
    // Build conversation context
    const messages = buildConversationContext(chatHistory, emotionState, conversationState, language);

    // Add current user message
    messages.push({ role: 'user', content: userMessage });

    // Call OLLAMA API
    const response = await fetch(`${OLLAMA_API_URL}/api/chat`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: OLLAMA_MODEL,
        messages: messages,
        stream: false,
        keep_alive: "10m", // Keep model for 10 minutes
        options: OLLAMA_OPTIONS
      }),
      signal: AbortSignal.timeout(OLLAMA_TIMEOUT_MS),
    });

    if (!response.ok) {
      // Try to get error details from response
      let errorDetail = response.statusText;
      try {
        const errorData = await response.json();
        if (errorData.error) {
          errorDetail = errorData.error;
        }
      } catch (e) {
        // Ignore JSON parse errors
      }
      throw new Error(`OLLAMA API error: ${response.status} - ${errorDetail}`);
    }

    const data = await response.json();

    // Check for errors in response
    if (data.error) {
      throw new Error(`OLLAMA error: ${data.error}`);
    }

    const content = data.message?.content || data.response;

    if (!content || typeof content !== 'string' || content.trim() === '') {
      throw new Error('OLLAMA returned empty or invalid response');
    }

    // Post-process to remove meta content and ensure clean response
    const processed = postProcessReply(content, language);

    // Log for debugging
    if (processed !== content) {
      console.log('[OLLAMA] Original:', content);
      console.log('[OLLAMA] Processed:', processed);
    }

    // If post-processing removed everything, use original
    if (!processed || processed.length < 3) {
      console.warn('[OLLAMA] Post-processing removed too much, using original');
      return content;
    }

    return processed;

  } catch (error) {
    console.error('OLLAMA API error:', error);
    console.error('Error details:', error.message);

    // Fallback to simple response if OLLAMA is not available
    return getFallbackResponse(userMessage, emotionState, language);
  }
}

// Fallback responses if OLLAMA is not available (language and character aware)
const BOT_NAMES = { tr: 'Dilara', en: 'Sofia' };

const FALLBACK_TEXT = {
  tr: {
    greeting: ['Selam! Nasılsın? 😊', 'Merhaba! Bugün nasıl geçiyor?'],
    howAreYou: ['İyiyim, sağ ol! Sen nasılsın? 😊', 'Fena değilim! Sende ne var ne yok?'],
    thanks: ['Rica ederim! 😊', 'Ne demek! 😊'],
    bye: ['Görüşürüz! Kendine iyi bak 👋', 'Güle güle! Yine gel 👋'],
    name: (name) => `Ben ${name}! Seninle sohbet etmek çok güzel 😊`,
    help: ['Benimle istediğin her şey hakkında sohbet edebilirsin! 😊'],
    emotions: {
      sadness: ['Buna üzüldüm. İstersen anlat, dinliyorum.', 'Zor görünüyor. Buradayım, konuşabiliriz.'],
      loneliness: ['Yalnız değilsin, ben buradayım. Konuşalım mı?', 'Buradayım. Ne istersen anlatabilirsin.'],
      anger: ['Seni anlıyorum, gerçekten sinir bozucu olmalı. Ne oldu?', 'Haklısın, insanı kızdırır. Anlatmak ister misin?'],
      frustration: ['Bıktırıcı bir durum gibi. Ne oldu?', 'Anlıyorum, insanı yoruyor böyle şeyler.'],
      anxiety: ['Endişelenme, birlikte düşünürüz. Seni en çok ne kaygılandırıyor?', 'Anlıyorum. Derin bir nefes al, buradayım.'],
      stress: ['Çok yüklenmişsin gibi. Biraz anlat, birlikte bakalım.', 'Stresli görünüyor. Kendine biraz zaman ayırmayı unutma.'],
      tired: ['Yorulmuşsun gibi. Biraz dinlenmek iyi gelebilir.', 'Dinlenmeyi hak ediyorsun bence.'],
      boredom: ['Sıkıldıysan bir şeyler konuşalım! Bugün ne yaptın?', 'Hadi bir oyun oynayalım: bana en sevdiğin filmi söyle!'],
      surprise: ['Vay! Ne oldu, anlat bakalım?', 'Hadi ya! Detayları merak ettim.'],
      joy: ['Buna çok sevindim! 😊', 'Harika! Neşen bana da geçti 😄'],
      love: ['Çok tatlısın 😊', 'Bu çok güzel 💕'],
      gratitude: ['Rica ederim! 😊', 'Ne demek, her zaman! 😊']
    },
    default: [
      'Hmm, ilginç. Devam et, dinliyorum.',
      'Anlıyorum. Ne düşünüyorsun bunun hakkında?',
      'Vay be! Daha fazla anlat bakalım.',
      'İlginç... söyle bakalım daha?',
      'Anladım anladım. Peki sen ne yapıyorsun?',
      'Hah, anlıyorum. Devam et!'
    ]
  },
  en: {
    greeting: ['Hey! How are you? 😊', "Hi! How's your day going?"],
    howAreYou: ["I'm good, thanks! How about you? 😊", "Not bad! What's up with you?"],
    thanks: ["You're welcome! 😊", 'Anytime! 😊'],
    bye: ['See you! Take care 👋', 'Bye! Come back soon 👋'],
    name: (name) => `I'm ${name}! Nice chatting with you 😊`,
    help: ['We can chat about anything you like! 😊'],
    emotions: {
      sadness: ["I'm sorry to hear that. Want to talk about it?", "That sounds hard. I'm here if you want to talk."],
      loneliness: ["You're not alone, I'm here. Want to talk?", "I'm here. Tell me anything you like."],
      anger: ['I get it, that sounds really annoying. What happened?', "That would make anyone mad. Want to tell me about it?"],
      frustration: ['That sounds frustrating. What happened?', 'I get it, things like that wear you out.'],
      anxiety: ["Don't worry, we can think it through. What worries you most?", "I hear you. Take a deep breath, I'm here."],
      stress: ["Sounds like you've got a lot on your plate. Tell me about it.", "That sounds stressful. Don't forget to take a break."],
      tired: ['You sound tired. Some rest might help.', 'You deserve a break, honestly.'],
      boredom: ["Bored? Let's talk! What did you do today?", "Let's play a game: tell me your favorite movie!"],
      surprise: ['Whoa! What happened?', 'No way! Tell me more.'],
      joy: ["That's great to hear! 😊", 'Awesome! Your good mood is contagious 😄'],
      love: ["Aww, that's sweet 😊", "That's lovely 💕"],
      gratitude: ["You're welcome! 😊", 'Anytime! 😊']
    },
    default: [
      "Hmm, interesting. Go on, I'm listening.",
      'I see. What do you think about it?',
      'Wow! Tell me more.',
      'Interesting... tell me more?',
      'Got it. So what are you up to?',
      'Hah, I see. Continue!'
    ]
  }
};

// Keywords are written in normalized form (lowercase, Turkish letters folded)
const FALLBACK_KEYWORDS = {
  name: ['adin', 'ismin', 'kimsin', 'your name', 'who are you'],
  help: ['yardim', 'help', 'ne yapabilirsin', 'what can you do'],
  thanks: ['tesekkur', 'sagol', 'sag ol', 'thanks', 'thank you'],
  bye: ['gule gule', 'hosca kal', 'gorusuruz', 'bye', 'goodbye', 'see you'],
  howAreYou: ['nasilsin', 'nasil gidiyor', 'naber', 'how are you', 'hows it going'],
  greeting: ['merhaba', 'selam', 'hello', 'hey', 'hi', 'heyo']
};

const pick = (list) => list[Math.floor(Math.random() * list.length)];

// Keywords must start a word. Longer ones may carry a suffix ("teşekkürler"),
// short ones must be the whole word ("hi" should not match "hiç").
function hasKeyword(text, keywords) {
  return keywords.some((keyword) => {
    const end = keyword.length > 3 ? '' : '(?:\\s|$)';
    return new RegExp(`(?:^|\\s)${keyword}${end}`).test(text);
  });
}

export function getFallbackResponse(userMessage, emotionState, language = 'tr') {
  const lang = language === 'en' ? 'en' : 'tr';
  const text = FALLBACK_TEXT[lang];
  const message = normalizeForEmotion(userMessage);

  if (hasKeyword(message, FALLBACK_KEYWORDS.name)) return text.name(BOT_NAMES[lang]);
  if (hasKeyword(message, FALLBACK_KEYWORDS.help)) return pick(text.help);

  // A clear feeling comes before small talk ("selam, çok üzgünüm" → empathy)
  const emotion = emotionState?.primary_emotion;
  if (emotion && emotion !== 'neutral' && text.emotions[emotion] &&
      (emotionState.confidence ?? 0) >= 0.5 && (emotionState.intensity ?? 0) >= 0.3) {
    return pick(text.emotions[emotion]);
  }

  if (hasKeyword(message, FALLBACK_KEYWORDS.thanks)) return pick(text.thanks);
  if (hasKeyword(message, FALLBACK_KEYWORDS.bye)) return pick(text.bye);
  if (hasKeyword(message, FALLBACK_KEYWORDS.howAreYou)) return pick(text.howAreYou);
  if (hasKeyword(message, FALLBACK_KEYWORDS.greeting)) return pick(text.greeting);

  return pick(text.default);
}

// Stream response from OLLAMA (for real-time typing effect)
// NOTE: Consumer must APPEND chunks, not overwrite
export async function* streamOllamaResponse(userMessage, chatHistory, emotionState, conversationState, language = 'tr') {
  try {
    const messages = buildConversationContext(chatHistory, emotionState, conversationState, language);
    messages.push({ role: 'user', content: userMessage });

    const response = await fetch(`${OLLAMA_API_URL}/api/chat`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: OLLAMA_MODEL,
        messages: messages,
        stream: true,
        keep_alive: "10m", // Keep model for 10 minutes
        options: OLLAMA_OPTIONS
      }),
    });

    if (!response.ok) {
      throw new Error(`OLLAMA API error: ${response.status} ${response.statusText}`);
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let fullContent = '';

    while (true) {
      const { done, value } = await reader.read();

      if (done) break;

      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() || '';

      for (const line of lines) {
        if (line.trim()) {
          try {
            const json = JSON.parse(line);

            // Check for errors
            if (json.error) {
              throw new Error(`OLLAMA stream error: ${json.error}`);
            }

            // Check if done
            if (json.done) {
              break;
            }

            // Yield content chunks (append, don't overwrite)
            if (json.message?.content) {
              const chunk = json.message.content;
              fullContent += chunk;
              yield chunk; // Consumer should append this
            }
          } catch (e) {
            // Skip invalid JSON lines
            if (e.name !== 'SyntaxError') {
              throw e;
            }
          }
        }
      }
    }

    // Return full content if needed
    if (fullContent.trim()) {
      return fullContent.trim();
    }

  } catch (error) {
    console.error('OLLAMA stream error:', error);
    const fallback = getFallbackResponse(userMessage, emotionState, language);
    yield fallback;
    return fallback;
  }
}
