"use client";

import React, { useEffect, useRef, useState } from 'react';
import Image from 'next/image';
import { intentsData } from './data/intents';
import {
  detectEmotionFromMessage,
  updateEmotionState,
  EMOTION_INFO,
  getEmotionLabel,
  getIntensityLevel
} from './utils/emotionDetection';
import { getOllamaResponse, getFallbackResponse, preloadOllamaModel, extractSlots } from './utils/ollamaClient';

const MAX_MESSAGE_LENGTH = 120;

const UI_TEXT = {
  tr: {
    open: 'Duygu detaylarını göster',
    title: 'Duygu Analizi',
    close: 'Kapat',
    none: 'Henüz bir duygu algılanmadı. Biraz sohbet edelim!',
    current: 'Genel ruh hali',
    secondary: 'Eşlik eden',
    intensity: 'Yoğunluk',
    confidence: 'Güven',
    trend: 'Eğilim',
    lastMessage: 'Son mesaj',
    triggers: 'Neye göre?',
    history: 'Son mesajlar',
    levels: { low: 'Hafif', medium: 'Orta', high: 'Yoğun' },
    trends: { increasing: '↑ Artıyor', decreasing: '↓ Azalıyor', stable: '→ Sabit' },
    sustained: (n) => `${n} mesajdır bu şekilde`,
    kinds: { word: 'kelime', negated: 'olumsuz', boost: 'güçlendirici', damp: 'azaltıcı', emoji: 'emoji', signal: 'yazım sinyali', contrast: 'zıtlık' }
  },
  en: {
    open: 'Show emotion details',
    title: 'Emotion Analysis',
    close: 'Close',
    none: 'No emotion detected yet. Let\'s chat a bit!',
    current: 'Overall mood',
    secondary: 'Mixed with',
    intensity: 'Intensity',
    confidence: 'Confidence',
    trend: 'Trend',
    lastMessage: 'Last message',
    triggers: 'Based on',
    history: 'Recent messages',
    levels: { low: 'Mild', medium: 'Moderate', high: 'Strong' },
    trends: { increasing: '↑ Rising', decreasing: '↓ Easing', stable: '→ Stable' },
    sustained: (n) => `Felt for ${n} messages`,
    kinds: { word: 'word', negated: 'negated', boost: 'intensifier', damp: 'softener', emoji: 'emoji', signal: 'typing signal', contrast: 'contrast' }
  }
};

const percent = (value) => `${Math.round((value || 0) * 100)}%`;
const emotionInfo = (emotion) => EMOTION_INFO[emotion] || EMOTION_INFO.neutral;

// Detail panel: overall mood (smoothed over the conversation), what the last
// message contained, which words/signals were used, and the recent history
function EmotionDetailPanel({ state, detection, language, onClose }) {
  const t = UI_TEXT[language] || UI_TEXT.tr;
  const label = (emotion) => getEmotionLabel(emotion, language);

  return (
    <div className="emotion-panel" role="dialog" aria-label={t.title}>
      <div className="emotion-panel__header">
        <span>{t.title}</span>
        <button type="button" className="emotion-panel__close" onClick={onClose} aria-label={t.close}>×</button>
      </div>

      {!state ? (
        <p className="emotion-panel__muted">{t.none}</p>
      ) : (
        <>
          <div className="emotion-panel__primary">
            <span className="emotion-panel__emoji">{emotionInfo(state.primary_emotion).emoji}</span>
            <div>
              <div className="emotion-panel__caption">{t.current}</div>
              <div className="emotion-panel__name" style={{ color: emotionInfo(state.primary_emotion).color }}>
                {label(state.primary_emotion)}
              </div>
              {state.secondary_emotion && (
                <div className="emotion-panel__caption">
                  {t.secondary}: {emotionInfo(state.secondary_emotion).emoji} {label(state.secondary_emotion)}
                </div>
              )}
            </div>
          </div>

          <div className="emotion-panel__stats">
            <div>
              <span>{t.intensity}</span>
              <strong>{t.levels[getIntensityLevel(state.intensity)]} · {percent(state.intensity)}</strong>
            </div>
            <div>
              <span>{t.confidence}</span>
              <strong>{percent(state.confidence)}</strong>
            </div>
            <div>
              <span>{t.trend}</span>
              <strong>{t.trends[state.trend] || t.trends.stable}</strong>
            </div>
          </div>

          {state.primary_emotion !== 'neutral' && (state.sustained_count || 0) >= 2 && (
            <div className="emotion-panel__note">{t.sustained(state.sustained_count)}</div>
          )}

          {detection && (
            <section className="emotion-panel__section">
              <h4>{t.lastMessage}</h4>
              {detection.top_emotions.length === 0 ? (
                <p className="emotion-panel__muted">{emotionInfo('neutral').emoji} {label('neutral')}</p>
              ) : (
                detection.top_emotions.map(({ emotion, score }) => (
                  <div key={emotion} className="emotion-row">
                    <span className="emotion-row__label">{emotionInfo(emotion).emoji} {label(emotion)}</span>
                    <div className="emotion-row__track">
                      <div className="emotion-row__fill" style={{ width: percent(score), backgroundColor: emotionInfo(emotion).color }}></div>
                    </div>
                    <span className="emotion-row__value">{percent(score)}</span>
                  </div>
                ))
              )}

              {detection.triggers.length > 0 && (
                <>
                  <h4>{t.triggers}</h4>
                  <div className="emotion-panel__chips">
                    {detection.triggers.map((trigger, i) => (
                      <span key={i} className={`emotion-chip emotion-chip--${trigger.kind}`} title={t.kinds[trigger.kind] || ''}>
                        {trigger.text}{trigger.kind === 'negated' ? ` (${t.kinds.negated})` : ''}
                      </span>
                    ))}
                  </div>
                </>
              )}
            </section>
          )}

          {state.history?.length > 0 && (
            <section className="emotion-panel__section">
              <h4>{t.history}</h4>
              <div className="emotion-panel__history">
                {state.history.map((entry, i) => (
                  <span
                    key={i}
                    title={`${label(entry.emotion)} · ${percent(entry.intensity)}`}
                    style={{ opacity: entry.emotion === 'neutral' ? 0.4 : 1 }}
                  >
                    {emotionInfo(entry.emotion).emoji}
                  </span>
                ))}
              </div>
            </section>
          )}
        </>
      )}
    </div>
  );
}

const App = () => {
  const [inputText, setInputText] = useState('');
  const [isEmojiPanelVisible, setEmojiPanelVisible] = useState(false);
  const [chatHistory, setChatHistory] = useState([]);
  const [isEmojiPickerReady, setIsEmojiPickerReady] = useState(false);
  const [isTyping, setIsTyping] = useState(false);
  const [language, setLanguage] = useState('tr'); // 'tr' or 'en'
  const [isEmotionPanelOpen, setEmotionPanelOpen] = useState(false);
  const [conversationState, setConversationState] = useState({
    slots: {},
    emotionState: null,
    lastDetection: null,
    messageCount: 0
  });
  const emojiPickerRef = useRef(null);
  const chatPanelRef = useRef(null);
  const chatSessionRef = useRef(0); // Changes with every language switch; replies of an older chat are dropped


  useEffect(() => {
    // Register the <emoji-picker> web component on the client only
    let cancelled = false;
    import('emoji-picker-element')
      .then(() => {
        if (!cancelled) setIsEmojiPickerReady(true);
      })
      .catch(() => {
        // If it fails, we just won't show the picker
        if (!cancelled) setIsEmojiPickerReady(false);
      });

    return () => {
      cancelled = true;
    };
  }, []);

  // Keep <html lang> in sync with the chat language (screen readers, spell check, hyphenation)
  useEffect(() => {
    document.documentElement.lang = language;
  }, [language]);

  // Preload OLLAMA model on app start (warmup)
  useEffect(() => {
    preloadOllamaModel().catch(() => {
      // Silently fail if OLLAMA is not available
    });
  }, []);

  useEffect(() => {
    const el = emojiPickerRef.current;
    if (!isEmojiPickerReady || !el) return;

    const onEmojiClick = (event) => {
      const emoji = event?.detail?.unicode;
      if (!emoji) return;
      setInputText((t) => (t + emoji).length <= MAX_MESSAGE_LENGTH ? t + emoji : t);
    };

    el.addEventListener('emoji-click', onEmojiClick);
    return () => el.removeEventListener('emoji-click', onEmojiClick);
  }, [isEmojiPickerReady]);

  // Scroll to bottom when new message is added
  useEffect(() => {
    if (chatPanelRef.current) {
      chatPanelRef.current.scrollTop = chatPanelRef.current.scrollHeight;
    }
  }, [chatHistory]);

  const getBotResponse = async (userMessage, currentLanguage) => {
    const emotionModel = intentsData.emotionModel;

    // 1. Emotion Detection - ANALYZE USER'S EMOTION FROM MESSAGE
    const detectedEmotion = detectEmotionFromMessage(userMessage, emotionModel);

    // 2. Update emotion state with EWMA (rolling average for smooth emotion tracking)
    // Computed once and used both for the UI and for the OLLAMA prompt
    // (updateEmotionState handles the first message, when there is no state yet)
    const smoothing = emotionModel?.smoothing || 0.3;
    const currentEmotionState = updateEmotionState(conversationState.emotionState, detectedEmotion, smoothing);

    setConversationState(prev => ({
      ...prev,
      emotionState: currentEmotionState,
      lastDetection: detectedEmotion,
      messageCount: prev.messageCount + 1
    }));

    // Log emotion detection for debugging (can be removed in production)
    if (currentEmotionState.primary_emotion !== 'neutral' && currentEmotionState.confidence > 0.4) {
      console.log(`[Emotion Detection] ${currentEmotionState.primary_emotion} (${Math.round(currentEmotionState.intensity * 100)}% intensity, ${Math.round(currentEmotionState.confidence * 100)}% confidence)`);
    }

    // Extract slots from message
    const slots = extractSlots(userMessage, currentLanguage);

    // Update conversation state with new slots
    setConversationState(prev => ({
      ...prev,
      slots: { ...prev.slots, ...slots }
    }));

    // Get response from OLLAMA
    let response = '';
    {
      try {
        // Get response from OLLAMA with emotion context
        response = await getOllamaResponse(
          userMessage,
          chatHistory,
          currentEmotionState,
          conversationState,
          currentLanguage
        );

        // Ensure response is not empty
        if (!response || response.trim() === '') {
          throw new Error('OLLAMA returned empty response');
        }
      } catch (error) {
        console.error('OLLAMA error:', error);
        // Same language- and emotion-aware fallback the OLLAMA client uses
        response = getFallbackResponse(userMessage, currentEmotionState, currentLanguage);
      }
    }

    // Final safety check: ensure response is not empty
    if (!response || response.trim() === '') {
      const emergencyFallbacks = currentLanguage === 'en' ? [
        "Hmm?",
        "Tell me?",
        "Yes?",
        "Go on...",
        "So?"
      ] : [
        "Hmm?",
        "Söyle bakalım?",
        "Evet?",
        "Devam et...",
        "E?"
      ];
      response = emergencyFallbacks[Math.floor(Math.random() * emergencyFallbacks.length)];
    }

    return response;
  };

  const handleInputChange = (event) => {
    setInputText(event.target.value);
  };

  const handleSubmit = async () => {
    if (inputText.trim() && !isTyping) {
      const userMessage = inputText.trim();
      const chatSession = chatSessionRef.current;

      // Add user message immediately
      setChatHistory(prev => [
        ...prev,
        { type: 'user', message: userMessage }
      ]);
      setInputText('');

      // Show typing indicator
      setIsTyping(true);

      // Get bot response
      const botMessage = await getBotResponse(userMessage, language);

      // The language was switched while waiting: this reply belongs to the old chat
      if (chatSession !== chatSessionRef.current) return;

      // Add bot message
      setChatHistory(prev => [
        ...prev,
        { type: 'bot', message: botMessage }
      ]);

      setIsTyping(false);
    }
  };

  const toggleEmojiPanel = () => {
    setEmojiPanelVisible(!isEmojiPanelVisible);
  };

  const handleKeyPress = (event) => {
    if (event.key === 'Enter') {
      handleSubmit();
    }
  };

  // Emoji selection is handled via emoji-picker-element's `emoji-click` event

  const handleMicrophoneClick = () => {
    // Placeholder for future voice input feature
    console.log('Microphone feature - coming soon');
  };

  const handleLanguageToggle = () => {
    // Toggle between Turkish and English
    setLanguage(prev => prev === 'tr' ? 'en' : 'tr');

    // Drop a reply that is still on its way
    chatSessionRef.current += 1;
    setIsTyping(false);

    // Clear chat history when switching languages (clean slate for new character)
    setChatHistory([]);

    // Reset conversation state
    setConversationState({
      slots: {},
      emotionState: null,
      lastDetection: null,
      messageCount: 0
    });
    setEmotionPanelOpen(false);

    // Clear input
    setInputText('');

    // Hide emoji panel
    setEmojiPanelVisible(false);
  };

  // Get emotion bar width based on emotion state
  const getEmotionBarWidth = (emotionState) => {
    if (!emotionState || emotionState.intensity === undefined) {
      return 5; // Minimal bar when neutral/starting
    }

    // Map intensity (0-1) to bar width (5-100%)
    // Higher intensity = fuller bar
    const width = Math.max(5, Math.min(100, emotionState.intensity * 100));

    return width;
  };

  // Get emotion bar color based on emotion state
  const getEmotionBarColor = (emotionState) => {
    if (!emotionState || !emotionState.primary_emotion) {
      return '#6b7280'; // Neutral gray
    }

    return emotionInfo(emotionState.primary_emotion).color;
  };

  return (
    <div className="App">
      <div className="menupage">
        <div className="p-0.5 rounded-3xl bg-white shadow-lg">
          <div className="bg-black rounded-3xl p-2">
            <div className="menubackground2">
              <div className="panel-speaker"></div>
              <div className="chat-header">
                <Image src="/xs.png" width={36} height={36} style={{ borderRadius: '50%', width: '2.25rem', height: '2.25rem' }} alt={language === 'en' ? 'Sofia' : 'Dilara'} priority />
                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.25rem', flex: 1 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                    <span className='text-lg'>{language === 'en' ? 'Sofia' : 'Dilara'}</span>
                    <button
                      type="button"
                      className="emotion-indicator"
                      onClick={() => setEmotionPanelOpen(open => !open)}
                      title={(UI_TEXT[language] || UI_TEXT.tr).open}
                      aria-expanded={isEmotionPanelOpen}
                    >
                      <span className="emotion-indicator__emoji">
                        {emotionInfo(conversationState.emotionState?.primary_emotion).emoji}
                      </span>
                      <div className="emotion-bar-container">
                        <div
                          className="emotion-bar"
                          style={{
                            width: `${getEmotionBarWidth(conversationState.emotionState)}%`,
                            backgroundColor: getEmotionBarColor(conversationState.emotionState)
                          }}
                        ></div>
                      </div>
                    </button>
                  </div>
                  <span className='text-sm' style={{ color: 'green' }}>
                    Online
                  </span>
                </div>
                <div className="panel-settings">
                  <button className="setting-panel" onClick={handleLanguageToggle} title={language === 'tr' ? 'Switch to English' : 'Türkçe\'ye Geç'}>
                    <span style={{ fontSize: '1.5rem' }}>{language === 'tr' ? '🇹🇷' : '🇺🇸'}</span>
                  </button>
                </div>
              </div>
              {isEmotionPanelOpen && (
                <EmotionDetailPanel
                  state={conversationState.emotionState}
                  detection={conversationState.lastDetection}
                  language={language}
                  onClose={() => setEmotionPanelOpen(false)}
                />
              )}
              <div id="chatPanel" ref={chatPanelRef} className="chatPanelt">
                {chatHistory.map((chat, index) => (
                  <div key={index} className={`chat-Text ${chat.type === 'bot' ? 'chat-bot' : 'chat-user'}`}>
                    <p>{chat.message}</p>
                  </div>
                ))}
                {isTyping && (
                  <div className="chat-Text chat-bot">
                    <p className="typing-indicator">
                      <span></span>
                      <span></span>
                      <span></span>
                    </p>
                  </div>
                )}
              </div>
            </div>
            <div id="panel-text" className="text-panel">
              <div id="panel-emote" className="emote-panel" style={{ display: isEmojiPanelVisible ? 'block' : 'none' }}>
                {isEmojiPickerReady ? (
                  <emoji-picker ref={emojiPickerRef}></emoji-picker>
                ) : (
                  <div style={{ padding: '0.75rem', fontSize: '0.9rem', color: 'rgba(255,255,255,0.8)' }}>
                    Emoji paneli yükleniyor...
                  </div>
                )}
              </div>

              <button onClick={toggleEmojiPanel} id="pop-up">🤔</button>
              <input
                id="input-text"
                className="text-input pl-2"
                type="text"
                maxLength={MAX_MESSAGE_LENGTH}
                value={inputText}
                onChange={handleInputChange}
                onKeyPress={handleKeyPress}
                placeholder="Mesajınızı yazın..."
              />
              <button onClick={handleMicrophoneClick} id="clicktButton" className="text-button">🎙️</button>
              <span id="timerGlock" className="glockTimer">{MAX_MESSAGE_LENGTH - inputText.length}</span>
              <div className="panel-touch"></div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

export default App;
