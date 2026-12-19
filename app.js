/* ============================================================
 * 실시간 미팅 자막 — Live Meeting Subtitle
 * 정적 웹 앱 (빌드 없음): GitHub Pages / Vercel 에서 그대로 동작
 *
 *  · 음성 인식  : Web Speech API (마이크) / OpenAI whisper-1 (탭 오디오, 4초 청크)
 *  · 한국어 번역 : OpenAI gpt-4o-mini / Google Gemini gemini-3.6-flash
 *                  / 무료 공개 번역(MyMemory) / 원문만 보기
 *  · API 키는 브라우저 localStorage 에만 저장됩니다.
 * ============================================================ */
(() => {
  'use strict';

  /* ============================================================
   * 0. 상수
   * ============================================================ */
  const STORAGE = {
    settings: 'lms.settings.v1',
    theme: 'lms.theme.v1',
    fontSize: 'lms.fontSize.v1',
    showOriginal: 'lms.showOriginal.v1',
    inputMode: 'lms.inputMode.v1',
    lang: 'lms.lang.v1',
  };

  const DEFAULT_SETTINGS = Object.freeze({
    engine: 'auto',          // auto | openai | gemini | mymemory | none
    openaiKey: '',
    geminiKey: '',
    useFreeFallback: true,   // 키가 없을 때 MyMemory 사용
  });

  const VALID_ENGINES = ['auto', 'openai', 'gemini', 'mymemory', 'none'];

  // 모델 목록: 앞의 모델을 먼저 쓰고, 제공자가 모델을 종료해 "model not found" 오류가 나면
  // 자동으로 다음 모델로 넘어가서 기억합니다.
  //  · OpenAI 번역: gpt-4o-mini (2027-01-14 종료 예정) → gpt-6-luna (OpenAI 권장 대체 모델)
  //  · Whisper    : whisper-1 (2027-02-26 종료 예정) → gpt-transcribe (OpenAI 권장 대체 모델)
  //  · Gemini 번역: gemini-2.0-flash 는 2026-06-01 종료되어, 공식 권장 대체 모델인 gemini-3.6-flash 부터 사용
  const OPENAI_TRANSLATE_MODELS = ['gpt-4o-mini', 'gpt-6-luna'];
  const WHISPER_MODELS = ['whisper-1', 'gpt-transcribe'];
  const GEMINI_INTERACTIONS_URL = 'https://generativelanguage.googleapis.com/v1beta/interactions';
  const GEMINI_INTERACTIONS_MODELS = ['gemini-3.5-flash-lite', 'gemini-3.6-flash', 'gemini-3.8-flash', 'gemini-4-hydrogen', 'gemini-helium'];
  const GEMINI_MODELS = ['gemini-3.5-flash-lite', 'gemini-3.6-flash', 'gemini-3.8-flash', 'gemini-2.5-flash-lite'];
  const FETCH_TIMEOUT_MS = 6500;
  let geminiInteractionsModelIndex = 0;
  let openaiTranslateModelIndex = 0;
  let whisperModelIndex = 0;
  let geminiModelIndex = 0;

  const OPENAI_CHAT_URL = 'https://api.openai.com/v1/chat/completions';
  const OPENAI_TRANSCRIBE_URL = 'https://api.openai.com/v1/audio/transcriptions';
  const GEMINI_URL_BASE = 'https://generativelanguage.googleapis.com/v1beta/models/';
  const MYMEMORY_URL = 'https://api.mymemory.translated.net/get';
  const MEMORY_MAX_CHARS = 450;

  const WHISPER_PROMPT_EN = 'Payment gateway, merchant acquiring, settlement, interchange fee, chargeback business meeting.';
  const WHISPER_PROMPT_JA = '決済代行、加盟店、精算、手数料、チャージバックに関するビジネス会議。';

  // 탭 오디오(Whisper) 모드 설정
  const WHISPER_CHUNK_SECONDS = 4;       // 4초 단위 오디오 청크
  const WHISPER_MAX_CHUNK_SECONDS = 5.6; // 말이 끊이지 않으면 최대 여기까지 모아서 전송
  const TARGET_SAMPLE_RATE = 16000;      // Whisper 전송용 샘플레이트 (WAV 16kHz mono)
  const SPEECH_RMS_THRESHOLD = 0.006;    // 이보다 조용한 청크는 무음으로 보고 전송하지 않음
  const SILENCE_RMS_THRESHOLD = 0.012;   // 4초 이후 말이 끝나는지 판단하는 꼬리 음량 기준

  const TRANSLATE_SYSTEM_PROMPT = [
    'You are a professional real-time interpreter producing Korean subtitles for business meetings between a Korean payment company (PG / fintech) and overseas merchants.',
    "Translate the speaker's utterance into natural, concise, polite Korean suitable for live subtitles (business meeting tone).",
    'Rules:',
    '- Output ONLY the Korean translation. No quotes, no explanations, no romanization, no original text.',
    '- Keep the meaning accurate; do not add or omit information. If the utterance is incomplete, translate what is there.',
    '- Use standard Korean payment-industry terminology: merchant = 가맹점, acquirer = 매입사, issuer = 발급사, settlement = 정산, interchange fee = 교환수수료, processing fee = 결제 수수료, chargeback = 차지백, refund = 환불, payout = 정산금 지급, onboarding = 온보딩, recurring payment = 정기결제, tokenization = 토큰화, checkout = 결제창, authorization = 승인, capture = 매입, KYC = KYC, fraud = 부정거래, reconciliation = 대사, MDR = 가맹점 수수료율, dispute = 분쟁.',
    '- Keep product names, company names, numbers, currencies and technical acronyms as they are.',
    '- If the utterance is already Korean, or is only noise / unintelligible, return it as is or an empty string.',
  ].join('\n');

  const SpeechRecognitionCtor = window.SpeechRecognition || window.webkitSpeechRecognition || null;

  /* ============================================================
   * 1. DOM & 상태
   * ============================================================ */
  const el = {};

  const state = {
    settings: { ...DEFAULT_SETTINGS },
    theme: 'dark',
    fontSize: 'normal',
    showOriginal: true,
    inputMode: 'mic',   // mic | tab
    lang: 'en-US',      // en-US | ja-JP | auto (auto 는 탭 오디오 Whisper 전용)
    listening: false,
    interimText: '',
    entries: [],
    nextId: 1,
    session: 0,
    activeEngine: 'none',
  };

  // 대화 로그 카드 DOM 참조 (entry.id -> { root, translation })
  const cardRefs = new Map();
  const notifiedErrorCodes = new Set();

  /* ============================================================
   * 2. 작은 도우미들
   * ============================================================ */
  const $ = (id) => document.getElementById(id);

  function pad2(n) { return String(n).padStart(2, '0'); }
  function formatClock(d) { return pad2(d.getHours()) + ':' + pad2(d.getMinutes()) + ':' + pad2(d.getSeconds()); }
  function formatDateTime(d) {
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()) + ' ' + formatClock(d);
  }
  function fileStamp(d) {
    return '' + d.getFullYear() + pad2(d.getMonth() + 1) + pad2(d.getDate()) + '-' + pad2(d.getHours()) + pad2(d.getMinutes());
  }
  function oneLine(text) { return String(text || '').replace(/\s+/g, ' ').trim(); }

  function persist(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch (_) { /* private mode 등 */ }
  }
  function loadJson(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      if (raw === null) return fallback;
      return JSON.parse(raw);
    } catch (_) { return fallback; }
  }

  function appError(message, code) {
    const err = new Error(message);
    err.code = code || 'error';
    return err;
  }

  function decodeHtmlEntities(str) {
    const ta = document.createElement('textarea');
    ta.innerHTML = str;
    return ta.value;
  }

  function toast(message, type = 'info', duration = 3800) {
    if (!el.toastStack) return;
    const node = document.createElement('div');
    node.className = 'toast toast-' + type;
    node.setAttribute('role', type === 'error' ? 'alert' : 'status');
    node.textContent = message;
    el.toastStack.appendChild(node);
    requestAnimationFrame(() => node.classList.add('show'));
    setTimeout(() => {
      node.classList.remove('show');
      setTimeout(() => node.remove(), 260);
    }, duration);
  }

  function notifyErrorOnce(message, code) {
    const key = code || message;
    if (notifiedErrorCodes.has(key)) return;
    notifiedErrorCodes.add(key);
    toast(message, 'error', 5600);
  }

  /* ============================================================
   * 3. 번역 엔진 결정 & 표시
   * ============================================================ */
  function hasOpenAIKey() { return !!(state.settings.openaiKey && state.settings.openaiKey.trim()); }
  function hasGeminiKey() { return !!(state.settings.geminiKey && state.settings.geminiKey.trim()); }

  function resolveEngine() {
    const s = state.settings;
    switch (s.engine) {
      case 'openai':
        return hasOpenAIKey() ? 'openai' : (s.useFreeFallback ? 'mymemory' : 'none');
      case 'gemini':
        return hasGeminiKey() ? 'gemini' : (s.useFreeFallback ? 'mymemory' : 'none');
      case 'mymemory':
        return 'mymemory';
      case 'none':
        return 'none';
      case 'auto':
      default:
        if (hasOpenAIKey()) return 'openai';
        if (hasGeminiKey()) return 'gemini';
        return s.useFreeFallback ? 'mymemory' : 'none';
    }
  }

  function engineName(engine) {
    switch (engine) {
      case 'openai': return 'OpenAI · ' + OPENAI_TRANSLATE_MODELS[openaiTranslateModelIndex];
      case 'gemini':
        return 'Gemini · ' + (isInteractionsKey(sanitizeApiKey(state.settings.geminiKey))
          ? GEMINI_INTERACTIONS_MODELS[geminiInteractionsModelIndex]
          : GEMINI_MODELS[geminiModelIndex]);
      case 'mymemory': return '무료 번역 (MyMemory)';
      case 'none': return '원문만 보기';
      default: return '';
    }
  }

  function activeEngineLabel() {
    const s = state.settings;
    let label = engineName(state.activeEngine) || '원문만 보기';
    if (s.engine === 'openai' && !hasOpenAIKey()) label += ' · OpenAI 키 미입력';
    if (s.engine === 'gemini' && !hasGeminiKey()) label += ' · Gemini 키 미입력';
    return label;
  }

  function updateEngineUI() {
    state.activeEngine = resolveEngine();
    if (el.engineChip) el.engineChip.textContent = '번역: ' + activeEngineLabel();
    if (el.activeEngineLabel) el.activeEngineLabel.textContent = activeEngineLabel();
  }

  /* ============================================================
   * 4. 번역 프로바이더
   * ============================================================ */
  function getContextPairs(entry) {
    const idx = state.entries.indexOf(entry);
    const pairs = [];
    for (let i = idx - 1; i >= 0 && pairs.length < 2; i--) {
      const e = state.entries[i];
      if (e && e.status === 'done' && e.translation) {
        pairs.unshift({ lang: e.lang, original: e.original, translation: e.translation });
      }
    }
    return pairs;
  }

  function cleanTranslation(text) {
    if (typeof text !== 'string') return '';
    let t = text.trim();
    t = t.replace(/^```[a-zA-Z]*\s*/, '').replace(/\s*```$/, '').trim();
    const wrapped = t.match(/^["“”'‘’「」『』]([\s\S]*)["“”'‘’「」『』]$/);
    if (wrapped && wrapped[1].trim()) t = wrapped[1].trim();
    return t;
  }

  async function readErrorDetail(res) {
    try {
      const j = await res.json();
      return (j && j.error && j.error.message) || '';
    } catch (_) { return ''; }
  }

  function isModelUnavailable(status, detail) {
    if (status === 404) return true;
    if (status !== 400) return false;
    return /model|not found|not supported|deprecated|shut ?down|sunset|retired|no longer/i.test(detail || '');
  }

  function openAIErrorFrom(status, detail) {
    if (status === 401) return appError('OpenAI API 키가 올바르지 않습니다. (401)', 'openai-auth');
    if (status === 403) return appError('OpenAI 접근이 거부되었습니다. (403)', 'openai-auth');
    if (status === 429) return appError('OpenAI 요청 한도 또는 크레딧을 확인해 주세요. (429)', 'openai-quota');
    return appError('OpenAI 오류 (' + status + ')' + (detail ? ': ' + detail.slice(0, 140) : ''), 'openai-api');
  }

  function geminiErrorFrom(status, detail) {
    if (status === 400 && /API key/i.test(detail)) return appError('Gemini API 키가 올바르지 않습니다. (400)', 'gemini-auth');
    if (status === 401 || status === 403) return appError('Gemini API 키가 올바르지 않거나 권한이 없습니다. (' + status + ')', 'gemini-auth');
    if (status === 429) return appError('Gemini 요청 한도를 초과했습니다. 잠시 후 다시 시도해 주세요. (429)', 'gemini-quota');
    return appError('Gemini 오류 (' + status + ')' + (detail ? ': ' + detail.slice(0, 140) : ''), 'gemini-api');
  }

  async function translateWithOpenAI(entry) {
    const key = (state.settings.openaiKey || '').trim();
    if (!key) throw appError('OpenAI API 키가 설정에 없습니다.', 'openai-auth');

    const messages = [{ role: 'system', content: TRANSLATE_SYSTEM_PROMPT }];
    for (const p of getContextPairs(entry)) {
      messages.push({ role: 'user', content: p.original });
      messages.push({ role: 'assistant', content: p.translation });
    }
    messages.push({ role: 'user', content: entry.original });

    let lastError = null;
    for (let i = openaiTranslateModelIndex; i < OPENAI_TRANSLATE_MODELS.length; i++) {
      const model = OPENAI_TRANSLATE_MODELS[i];
      const payload = { model, messages };
      if (model === 'gpt-4o-mini') payload.temperature = 0.2;
      else payload.reasoning_effort = 'none'; // 최신 모델은 자막용으로 추론을 끔

      let res;
      try {
        res = await fetch(OPENAI_CHAT_URL, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': 'Bearer ' + key,
          },
          body: JSON.stringify(payload),
        });
      } catch (_) {
        throw appError('OpenAI 서버에 연결하지 못했습니다. 네트워크를 확인해 주세요.', 'network');
      }
      if (res.ok) {
        openaiTranslateModelIndex = i;
        const data = await res.json();
        const raw = data && data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content;
        const cleaned = cleanTranslation(raw);
        if (!cleaned) throw appError('OpenAI 번역 결과가 비어 있습니다.', 'empty');
        return cleaned;
      }
      const detail = await readErrorDetail(res);
      if (isModelUnavailable(res.status, detail) && i < OPENAI_TRANSLATE_MODELS.length - 1) {
        lastError = openAIErrorFrom(res.status, detail);
        continue; // 모델이 종료되었으면 다음 모델로 자동 전환
      }
      throw openAIErrorFrom(res.status, detail);
    }
    throw lastError || appError('OpenAI 번역 모델을 사용할 수 없습니다.', 'openai-api');
  }

  function sanitizeApiKey(raw) {
    return String(raw || '').replace(/[^\x21-\x7E]/g, '');
  }

  function isInteractionsKey(key) {
    return /^AQ\./i.test(key || '');
  }

  function extractInteractionsText(data) {
    if (!data || typeof data !== 'object') return '';
    if (typeof data.output_text === 'string' && data.output_text.trim()) return data.output_text;
    if (typeof data.text === 'string' && data.text.trim()) return data.text;
    const chunks = [];
    const readPart = (p) => {
      if (!p) return;
      if (typeof p === 'string') { chunks.push(p); return; }
      if (p.type === 'thought') return;
      if (typeof p.text === 'string') chunks.push(p.text);
      if (typeof p.content === 'string') chunks.push(p.content);
      else if (Array.isArray(p.content)) p.content.forEach(readPart);
      else if (p.content && Array.isArray(p.content.parts)) p.content.parts.forEach(readPart);
      if (Array.isArray(p.parts)) p.parts.forEach(readPart);
    };
    if (Array.isArray(data.steps)) data.steps.forEach(readPart);
    if (!chunks.length && Array.isArray(data.outputs)) data.outputs.forEach(readPart);
    if (!chunks.length && data.output) readPart(data.output);
    if (!chunks.length && Array.isArray(data.candidates) && data.candidates[0]) readPart(data.candidates[0]);
    return chunks.join('');
  }

  async function fetchWithTimeout(url, options, timeoutMs = FETCH_TIMEOUT_MS) {
    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs) : null;
    try {
      return await fetch(url, ctrl ? { ...options, signal: ctrl.signal } : options);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  async function translateWithGeminiInteractions(entry, key, input) {
    const bodyBase = {
      input: TRANSLATE_SYSTEM_PROMPT + '\n\n' + input,
    };
    let lastError = null;
    for (let i = geminiInteractionsModelIndex; i < GEMINI_INTERACTIONS_MODELS.length; i++) {
      const model = GEMINI_INTERACTIONS_MODELS[i];
      let res;
      try {
        res = await fetchWithTimeout(GEMINI_INTERACTIONS_URL, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': key,
          },
          body: JSON.stringify({ model, ...bodyBase }),
        });
      } catch (err) {
        const isTimeout = err && err.name === 'AbortError';
        if (i < GEMINI_INTERACTIONS_MODELS.length - 1) {
          lastError = appError(isTimeout ? (model + ' 응답 시간 초과') : ('연결 오류: ' + (err && err.message ? err.message : '네트워크')), 'network');
          continue;
        }
        const reason = isTimeout ? '응답 시간 초과(6.5초)' : (err && err.message ? err.message : '네트워크 오류');
        throw appError('Gemini Interactions 서버에 연결하지 못했습니다 (' + reason + ').', 'network');
      }
      if (res.ok) {
        const data = await res.json();
        const raw = extractInteractionsText(data);
        const cleaned = cleanTranslation(raw);
        if (!cleaned) {
          const preview = JSON.stringify(data).slice(0, 160);
          if (i < GEMINI_INTERACTIONS_MODELS.length - 1) {
            lastError = appError('Gemini 번역 결과가 비어 있습니다 (' + model + ': ' + preview + ')', 'empty');
            continue;
          }
          throw appError('Gemini 번역 결과가 비어 있습니다 (' + model + ': ' + preview + ')', 'empty');
        }
        geminiInteractionsModelIndex = i;
        return cleaned;
      }
      const detail = await readErrorDetail(res);
      if ((isModelUnavailable(res.status, detail) || res.status === 503) && i < GEMINI_INTERACTIONS_MODELS.length - 1) {
        lastError = geminiErrorFrom(res.status, detail);
        continue;
      }
      throw geminiErrorFrom(res.status, detail);
    }
    throw lastError || appError('Gemini Interactions 모델을 사용할 수 없습니다.', 'gemini-api');
  }

  async function translateWithGemini(entry) {
    const key = sanitizeApiKey(state.settings.geminiKey);
    if (!key) throw appError('Gemini API 키가 설정에 없습니다.', 'gemini-auth');

    const context = getContextPairs(entry);
    let input = '';
    if (context.length) {
      input += '[최근 대화 맥락 — 용어와 말투 참고용]\n';
      for (const p of context) {
        input += '원문(' + p.lang + '): ' + p.original + '\n번역: ' + p.translation + '\n';
      }
      input += '\n';
    }
    input += '[번역할 발화]\n' + entry.original;

    if (isInteractionsKey(key)) {
      return translateWithGeminiInteractions(entry, key, input);
    }

    const body = {
      system_instruction: { parts: [{ text: TRANSLATE_SYSTEM_PROMPT }] },
      contents: [{ role: 'user', parts: [{ text: input }] }],
      generationConfig: { temperature: 0.2, maxOutputTokens: 1024 },
    };

    let lastError = null;
    for (let i = geminiModelIndex; i < GEMINI_MODELS.length; i++) {
      const model = GEMINI_MODELS[i];
      let res;
      try {
        res = await fetch(GEMINI_URL_BASE + model + ':generateContent?key=' + encodeURIComponent(key), {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(body),
        });
      } catch (err) {
        const reason = err && err.message ? err.message : '네트워크 오류';
        throw appError('Gemini 서버에 연결하지 못했습니다 (' + reason + '). 네트워크나 광고/콘텐츠 차단기를 확인해 주세요.', 'network');
      }
      if (res.ok) {
        geminiModelIndex = i;
        const data = await res.json();
        const cand = data && data.candidates && data.candidates[0];
        const parts = cand && cand.content && cand.content.parts;
        const raw = Array.isArray(parts) ? parts.map((p) => (p && p.text) || '').join('') : '';
        const cleaned = cleanTranslation(raw);
        if (!cleaned) {
          const blocked = data && data.promptFeedback && data.promptFeedback.blockReason;
          if (blocked) throw appError('Gemini가 요청을 차단했습니다: ' + blocked, 'gemini-blocked');
          if (cand && cand.finishReason && cand.finishReason !== 'STOP') {
            throw appError('Gemini 응답이 중단되었습니다: ' + cand.finishReason, 'gemini-api');
          }
          throw appError('Gemini 번역 결과가 비어 있습니다.', 'empty');
        }
        return cleaned;
      }
      const detail = await readErrorDetail(res);
      if (isModelUnavailable(res.status, detail) && i < GEMINI_MODELS.length - 1) {
        lastError = geminiErrorFrom(res.status, detail);
        continue; // 모델이 종료되었으면 다음 모델로 자동 전환
      }
      throw geminiErrorFrom(res.status, detail);
    }
    throw lastError || appError('Gemini 번역 모델을 사용할 수 없습니다.', 'gemini-api');
  }

  function splitForMyMemory(text) {
    if (text.length <= MEMORY_MAX_CHARS) return [text];
    const sentences = text.match(/[^.!?。！？\n]+[.!?。！？\n]*/g) || [text];
    const chunks = [];
    let cur = '';
    for (const s of sentences) {
      if ((cur + s).length > MEMORY_MAX_CHARS) {
        if (cur.trim()) chunks.push(cur.trim());
        if (s.length > MEMORY_MAX_CHARS) {
          for (let i = 0; i < s.length; i += MEMORY_MAX_CHARS) {
            const piece = s.slice(i, i + MEMORY_MAX_CHARS).trim();
            if (piece) chunks.push(piece);
          }
          cur = '';
        } else {
          cur = s;
        }
      } else {
        cur += s;
      }
    }
    if (cur.trim()) chunks.push(cur.trim());
    return chunks.length ? chunks : [text.slice(0, MEMORY_MAX_CHARS)];
  }

  async function translateWithMyMemory(entry) {
    const src = entry.lang === 'JA' ? 'ja' : 'en';
    const chunks = splitForMyMemory(entry.original);
    const out = [];

    for (const chunk of chunks) {
      const url = MYMEMORY_URL + '?q=' + encodeURIComponent(chunk) + '&langpair=' + src + '|ko';
      let res;
      try {
        res = await fetch(url);
      } catch (_) {
        throw appError('무료 번역 서버에 연결하지 못했습니다.', 'network');
      }
      if (!res.ok) {
        if (res.status === 429) throw appError('무료 번역 요청이 너무 많습니다. 잠시 후 다시 시도해 주세요. (429)', 'mymemory-quota');
        throw appError('무료 번역 오류 (' + res.status + ')', 'mymemory-api');
      }
      let data;
      try { data = await res.json(); } catch (_) { throw appError('무료 번역 응답을 해석하지 못했습니다.', 'mymemory-api'); }

      const status = Number(data && data.responseStatus);
      const raw = data && data.responseData && typeof data.responseData.translatedText === 'string'
        ? data.responseData.translatedText
        : '';

      const warning = status !== 200 || /MYMEMORY WARNING/i.test(raw) || /INVALID LANGUAGE PAIR/i.test(raw) || !raw.trim();
      if (warning) {
        if (status === 429 || /MYMEMORY WARNING/i.test(raw) || /USED ALL AVAILABLE FREE TRANSLATIONS/i.test(raw)) {
          throw appError('무료 번역(MyMemory) 한도를 초과했습니다. 설정(⚙)에서 OpenAI 또는 Gemini 키를 입력하면 계속 번역됩니다.', 'mymemory-quota');
        }
        throw appError('무료 번역에 실패했습니다. 잠시 후 다시 시도해 주세요.', 'mymemory-api');
      }
      out.push(decodeHtmlEntities(raw).trim());
    }

    const joined = out.join(' ').trim();
    if (!joined) throw appError('번역 결과가 비어 있습니다.', 'empty');
    return joined;
  }

  function translateEntryWith(engine, entry) {
    if (engine === 'openai') return translateWithOpenAI(entry);
    if (engine === 'gemini') return translateWithGemini(entry);
    if (engine === 'mymemory') return translateWithMyMemory(entry);
    return Promise.reject(appError('번역 엔진이 비활성화되어 있습니다.', 'none'));
  }

  /* ---------- 번역 요청 큐 (순서 보장) ---------- */
  let translationChain = Promise.resolve();

  function enqueueTranslation(entry) {
    translationChain = translationChain.then(() => translateEntry(entry)).catch(() => { /* 내부에서 처리 */ });
  }

  async function translateEntry(entry) {
    if (!state.entries.includes(entry)) return;
    const engine = state.activeEngine;
    if (engine === 'none') {
      entry.status = 'none';
      entry.error = null;
      updateCard(entry);
      updateLive();
      return;
    }
    entry.status = 'pending';
    entry.error = null;
    updateCard(entry);
    updateLive();
    try {
      const result = await translateEntryWith(engine, entry);
      if (!state.entries.includes(entry)) return;
      entry.translation = result;
      entry.status = 'done';
    } catch (err) {
      if (!state.entries.includes(entry)) return;
      entry.status = 'error';
      entry.error = (err && err.message) ? err.message : '번역에 실패했습니다.';
      notifyErrorOnce(entry.error, err && err.code);
    }
    updateCard(entry);
    updateLive();
    scrollLogToBottom(false);
  }

  function retryEntry(entry) {
    if (!state.entries.includes(entry)) return;
    updateEngineUI();
    if (state.activeEngine === 'none') {
      toast('번역 엔진이 "원문만 보기"로 설정되어 있습니다. 설정(⚙)에서 엔진을 선택해 주세요.', 'info');
      return;
    }
    entry.status = 'pending';
    entry.error = null;
    updateCard(entry);
    updateLive();
    enqueueTranslation(entry);
  }

  /* ============================================================
   * 5. 대화 항목(entry) & 로그 카드
   * ============================================================ */
  function addEntry(original, langLabel) {
    const text = oneLine(original);
    if (!text) return null;
    const entry = {
      id: state.nextId++,
      time: new Date(),
      lang: langLabel === 'JA' ? 'JA' : 'EN',
      original: text,
      translation: null,
      status: state.activeEngine === 'none' ? 'none' : 'pending',
      error: null,
    };
    state.entries.push(entry);

    const card = createCard(entry);
    el.logEmpty.hidden = true;
    el.logList.appendChild(card);
    renderLogMeta();
    scrollLogToBottom(true);
    updateLive();

    if (entry.status === 'pending') enqueueTranslation(entry);
    return entry;
  }

  function createCard(entry) {
    const root = document.createElement('article');
    root.className = 'card';
    root.dataset.id = String(entry.id);

    const meta = document.createElement('div');
    meta.className = 'card-meta';

    const timeEl = document.createElement('time');
    timeEl.className = 'card-time';
    timeEl.textContent = formatClock(entry.time);

    const badge = document.createElement('span');
    badge.className = 'lang-badge lang-' + entry.lang;
    badge.textContent = entry.lang;

    meta.append(timeEl, badge);

    const original = document.createElement('p');
    original.className = 'card-original';
    original.textContent = entry.original;

    const translation = document.createElement('p');
    translation.className = 'card-translation';

    root.append(meta, original, translation);
    cardRefs.set(entry.id, { root, translation });
    updateCardElement(entry);
    return root;
  }

  function updateCard(entry) {
    updateCardElement(entry);
  }

  function updateCardElement(entry) {
    const ref = cardRefs.get(entry.id);
    if (!ref) return;
    const { root, translation } = ref;
    translation.classList.remove('pending', 'error');
    const oldRetry = root.querySelector('.card-retry');
    if (oldRetry) oldRetry.remove();

    if (entry.status === 'done') {
      translation.hidden = false;
      translation.textContent = entry.translation || '';
    } else if (entry.status === 'pending') {
      translation.hidden = false;
      translation.textContent = '번역 중…';
      translation.classList.add('pending');
    } else if (entry.status === 'error') {
      translation.hidden = false;
      translation.textContent = '⚠ ' + (entry.error || '번역 실패');
      translation.classList.add('error');
      const retry = document.createElement('button');
      retry.type = 'button';
      retry.className = 'card-retry';
      retry.textContent = '다시 시도';
      retry.addEventListener('click', () => retryEntry(entry));
      root.appendChild(retry);
    } else {
      // 원문만 보기 모드
      translation.hidden = true;
      translation.textContent = '';
    }
  }

  function renderLogMeta() {
    const n = state.entries.length;
    el.logCount.textContent = String(n);
    el.logEmpty.hidden = n > 0;
    const none = n === 0;
    el.copyBtn.disabled = none;
    el.mdBtn.disabled = none;
    el.txtBtn.disabled = none;
    el.clearBtn.disabled = none;
  }

  /* ---------- 로그 자동 스크롤 ---------- */
  let autoScroll = true;

  function scrollLogToBottom(force) {
    if (force) autoScroll = true;
    if (!autoScroll) return;
    requestAnimationFrame(() => {
      if (!autoScroll) return;
      el.logList.scrollTop = el.logList.scrollHeight;
    });
  }

  /* ============================================================
   * 6. 라이브 자막 영역 & 상태 표시
   * ============================================================ */
  function updateLive() {
    const latest = state.entries.length ? state.entries[state.entries.length - 1] : null;

    // 원문 (현재 말하는 중인 interim 우선)
    let originalText = '';
    let isInterim = false;
    if (state.interimText) {
      originalText = state.interimText;
      isInterim = true;
    } else if (latest) {
      originalText = latest.original;
    }
    if (state.showOriginal && originalText) {
      el.liveOriginal.hidden = false;
      el.liveOriginal.textContent = originalText;
      el.liveOriginal.classList.toggle('is-interim', isInterim);
    } else {
      el.liveOriginal.hidden = true;
      el.liveOriginal.textContent = '';
      el.liveOriginal.classList.remove('is-interim');
    }

    // 한국어 번역 (가장 최근 항목 기준)
    let text = '';
    let mode = 'hint';
    if (!latest) {
      text = state.listening
        ? '듣고 있습니다… 말씀해 주세요.'
        : '자막 시작을 누르고 말하면 여기에 한국어 자막이 크게 표시됩니다.';
      mode = 'hint';
    } else if (latest.status === 'done') {
      text = latest.translation || '';
      mode = 'done';
    } else if (latest.status === 'pending') {
      text = '번역 중…';
      mode = 'pending';
    } else if (latest.status === 'error') {
      text = '⚠ 번역 실패 — 로그 카드에서 "다시 시도"를 누를 수 있습니다.';
      mode = 'error';
    } else {
      text = '원문만 보기 모드 — 설정(⚙)에서 번역 엔진을 선택하면 한국어 번역이 표시됩니다.';
      mode = 'hint';
    }
    el.liveTranslation.dataset.state = mode;
    el.liveTranslation.textContent = text;
  }

  function setStatus(statusState, text) {
    el.statusPill.dataset.state = statusState;
    el.statusText.textContent = text;
    el.stage.classList.toggle('is-listening', statusState === 'listening');
  }

  function updateStartButton() {
    if (state.listening) {
      el.startBtn.dataset.listening = 'true';
      el.startBtn.setAttribute('aria-label', '자막 중지');
      el.startIcon.textContent = '■';
      el.startLabel.textContent = '중지';
    } else {
      el.startBtn.dataset.listening = 'false';
      el.startBtn.setAttribute('aria-label', '자막 시작');
      el.startIcon.textContent = '▶';
      el.startLabel.textContent = '자막 시작';
    }
  }

  /* ============================================================
   * 7. 컨트롤 동기화
   * ============================================================ */
  function updateSourceHint() {
    if (state.inputMode === 'tab') {
      el.sourceHint.textContent = 'PC Chrome/Edge: "자막 시작"을 누르면 공유 창이 열립니다. 화상회의 탭을 고르고 "탭 오디오 공유"를 꼭 체크하세요. 4초 단위로 Whisper가 인식합니다.';
    } else if (!SpeechRecognitionCtor) {
      el.sourceHint.textContent = '이 브라우저는 마이크 실시간 인식(Web Speech API)을 지원하지 않습니다. Chrome·Edge·Safari 최신 버전을 사용하거나, OpenAI 키를 입력해 "탭 오디오(Whisper)" 모드를 사용하세요.';
    } else if (state.activeEngine === 'mymemory') {
      el.sourceHint.textContent = 'API 키 없이 무료 번역(MyMemory)으로 바로 쓸 수 있습니다. 설정(⚙)에서 OpenAI 또는 Gemini 키를 입력하면 결제·비즈니스 문맥에 맞는 고정확도 번역이 됩니다.';
    } else if (state.activeEngine === 'none') {
      el.sourceHint.textContent = '지금은 "원문만 보기" 모드입니다. 설정(⚙)에서 번역 엔진을 선택하면 한국어 자막이 표시됩니다.';
    } else {
      el.sourceHint.textContent = '마이크로 들어오는 영어/일본어를 실시간 인식해 한국어로 번역합니다. 키·엔진은 설정(⚙)에서 바꿀 수 있습니다.';
    }
  }

  function syncControls() {
    // 입력 소스
    el.inputModeGroup.querySelectorAll('[data-input-mode]').forEach((btn) => {
      const on = btn.dataset.inputMode === state.inputMode;
      btn.classList.toggle('active', on);
      btn.setAttribute('aria-checked', on ? 'true' : 'false');
      btn.disabled = state.listening;
    });

    // 언어
    const autoAllowed = state.inputMode === 'tab';
    el.langGroup.querySelectorAll('[data-lang]').forEach((btn) => {
      const on = btn.dataset.lang === state.lang;
      btn.classList.toggle('active', on);
      btn.setAttribute('aria-checked', on ? 'true' : 'false');
      const isAuto = btn.dataset.lang === 'auto';
      btn.disabled = state.listening || (isAuto && !autoAllowed);
      if (isAuto) {
        btn.title = autoAllowed
          ? 'Whisper가 영어/일본어를 자동으로 감지합니다'
          : '탭 오디오(Whisper) 모드에서 사용할 수 있습니다';
      }
    });

    // 글자 크기
    el.fontGroup.querySelectorAll('[data-size]').forEach((btn) => {
      const on = btn.dataset.size === state.fontSize;
      btn.classList.toggle('active', on);
      btn.setAttribute('aria-checked', on ? 'true' : 'false');
    });

    // 원문 표시 스위치
    el.showOriginalToggle.setAttribute('aria-checked', state.showOriginal ? 'true' : 'false');
    el.showOriginalToggle.classList.toggle('on', state.showOriginal);
    el.showOriginalText.textContent = state.showOriginal ? '켬' : '끔';

    updateEngineUI();
    updateSourceHint();
  }

  /* ============================================================
   * 8. 화면 절전 방지 (Wake Lock)
   * ============================================================ */
  let wakeLock = null;

  async function acquireWakeLock() {
    try {
      if ('wakeLock' in navigator && navigator.wakeLock && !wakeLock) {
        wakeLock = await navigator.wakeLock.request('screen');
        wakeLock.addEventListener('release', () => { wakeLock = null; });
      }
    } catch (_) { /* 지원하지 않거나 백그라운드면 무시 */ }
  }

  function releaseWakeLock() {
    if (wakeLock) {
      try { wakeLock.release(); } catch (_) { /* ignore */ }
      wakeLock = null;
    }
  }

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && state.listening) acquireWakeLock();
  });

  /* ============================================================
   * 9. 마이크 실시간 인식 (Web Speech API)
   * ============================================================ */
  let recognition = null;
  let recognitionRestartTimer = null;
  let recognitionNetworkFails = 0;

  function disposeRecognition() {
    if (!recognition) return;
    const rec = recognition;
    recognition = null;
    try { rec.onend = null; rec.onerror = null; rec.onresult = null; rec.onstart = null; } catch (_) { /* ignore */ }
    try { rec.abort(); } catch (_) { /* ignore */ }
  }

  function startMic() {
    if (!SpeechRecognitionCtor) {
      toast('이 브라우저는 마이크 음성 인식(Web Speech API)을 지원하지 않습니다. Chrome·Edge·Safari를 사용하거나, PC에서 "탭 오디오(Whisper)" 모드를 사용해 주세요.', 'error', 6000);
      return;
    }
    state.listening = true;
    state.interimText = '';
    state.session++;
    recognitionNetworkFails = 0;
    notifiedErrorCodes.clear();
    updateStartButton();
    syncControls();
    setStatus('listening', state.lang === 'ja-JP' ? '듣는 중 · 日本語 (마이크)' : '듣는 중 · English (마이크)');
    updateLive();
    acquireWakeLock();
    beginRecognition();
  }

  function scheduleRecognitionRestart(session, delay) {
    clearTimeout(recognitionRestartTimer);
    recognitionRestartTimer = setTimeout(() => {
      if (state.listening && state.inputMode === 'mic' && session === state.session) beginRecognition();
    }, delay);
  }

  function beginRecognition() {
    if (!state.listening || state.inputMode !== 'mic') return;
    const session = state.session;
    disposeRecognition();

    let rec;
    try {
      rec = new SpeechRecognitionCtor();
    } catch (_) {
      handleMicFatal('음성 인식기를 시작하지 못했습니다.');
      return;
    }
    recognition = rec;
    rec.lang = state.lang === 'ja-JP' ? 'ja-JP' : 'en-US';
    rec.continuous = true;
    rec.interimResults = true;
    rec.maxAlternatives = 1;

    rec.onstart = () => {
      if (recognition !== rec) return;
      recognitionNetworkFails = 0;
    };

    rec.onresult = (event) => {
      if (recognition !== rec || session !== state.session || !state.listening) return;
      let interim = '';
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const result = event.results[i];
        const transcript = result && result[0] ? result[0].transcript : '';
        if (result && result.isFinal) {
          const text = transcript.trim();
          if (text) {
            state.interimText = '';
            addEntry(text, state.lang === 'ja-JP' ? 'JA' : 'EN');
          }
        } else {
          interim += transcript;
        }
      }
      state.interimText = interim.trim();
      updateLive();
    };

    rec.onerror = (event) => {
      if (recognition !== rec || session !== state.session) return;
      const err = (event && event.error) || 'unknown';
      if (err === 'not-allowed' || err === 'service-not-allowed') {
        handleMicFatal('마이크 권한이 없거나 음성 인식 세션이 종료되었습니다. 주소창의 마이크 권한을 확인한 뒤 "자막 시작"을 다시 눌러 주세요.');
      } else if (err === 'audio-capture') {
        handleMicFatal('마이크를 찾을 수 없습니다. 마이크 연결을 확인해 주세요.');
      } else if (err === 'language-not-supported') {
        handleMicFatal('선택한 언어는 이 브라우저의 음성 인식에서 지원되지 않습니다. Chrome·Edge·Safari를 사용해 주세요.');
      } else if (err === 'network') {
        recognitionNetworkFails++;
        if (recognitionNetworkFails >= 3) {
          handleMicFatal('음성 인식 서버에 연결하지 못했습니다. 인터넷 연결을 확인해 주세요. (Chrome 음성 인식은 인터넷이 필요합니다)');
        }
      }
      // 'no-speech', 'aborted' 등은 onend 에서 자동 재시작
    };

    rec.onend = () => {
      if (recognition !== rec || session !== state.session) return;
      if (!state.listening) return;
      // Chrome 은 침묵이 길면, iOS Safari 는 약 1분 뒤 세션이 끝나므로 자동 재시작
      scheduleRecognitionRestart(session, 250);
    };

    try {
      rec.start();
    } catch (_) {
      // InvalidStateError 등 — 잠시 뒤 재시도
      scheduleRecognitionRestart(session, 600);
    }
  }

  function handleMicFatal(message) {
    toast(message, 'error', 6200);
    stopListening();
  }

  /* ============================================================
   * 10. 화상회의 탭 오디오 모드 (getDisplayMedia + Whisper 4초 청크)
   * ============================================================ */
  let tabCapture = null;
  let whisperChain = Promise.resolve();

  function rms(arr) {
    let sum = 0;
    for (let i = 0; i < arr.length; i++) sum += arr[i] * arr[i];
    return Math.sqrt(sum / (arr.length || 1));
  }

  function rmsOfLast(arr, count) {
    const n = Math.min(count, arr.length);
    let sum = 0;
    for (let i = arr.length - n; i < arr.length; i++) sum += arr[i] * arr[i];
    return Math.sqrt(sum / (n || 1));
  }

  function downsampleTo16k(input, inRate) {
    if (inRate === TARGET_SAMPLE_RATE) return input;
    const ratio = inRate / TARGET_SAMPLE_RATE;
    const outLength = Math.max(1, Math.floor(input.length / ratio));
    const out = new Float32Array(outLength);
    for (let i = 0; i < outLength; i++) {
      const idx = i * ratio;
      const i0 = Math.floor(idx);
      const i1 = Math.min(i0 + 1, input.length - 1);
      const frac = idx - i0;
      out[i] = input[i0] * (1 - frac) + input[i1] * frac;
    }
    return out;
  }

  function encodeWav16(samples, sampleRate) {
    const bytesPerSample = 2;
    const dataSize = samples.length * bytesPerSample;
    const buffer = new ArrayBuffer(44 + dataSize);
    const view = new DataView(buffer);
    const writeStr = (offset, str) => {
      for (let i = 0; i < str.length; i++) view.setUint8(offset + i, str.charCodeAt(i));
    };
    writeStr(0, 'RIFF');
    view.setUint32(4, 36 + dataSize, true);
    writeStr(8, 'WAVE');
    writeStr(12, 'fmt ');
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);                       // PCM
    view.setUint16(22, 1, true);                       // mono
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, sampleRate * bytesPerSample, true);
    view.setUint16(32, bytesPerSample, true);
    view.setUint16(34, 16, true);                      // 16-bit
    writeStr(36, 'data');
    view.setUint32(40, dataSize, true);
    let offset = 44;
    for (let i = 0; i < samples.length; i++) {
      const s = Math.max(-1, Math.min(1, samples[i]));
      view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
      offset += 2;
    }
    return new Blob([buffer], { type: 'audio/wav' });
  }

  function startTabAudio() {
    if (!hasOpenAIKey()) {
      toast('탭 오디오(Whisper) 모드는 OpenAI API 키가 필요합니다. 설정에서 키를 입력해 주세요.', 'warn', 5200);
      openSettings();
      return;
    }
    if (!navigator.mediaDevices || !navigator.mediaDevices.getDisplayMedia) {
      toast('이 브라우저는 화면/탭 오디오 공유를 지원하지 않습니다. PC의 Chrome 또는 Edge에서 사용해 주세요.', 'error', 5600);
      return;
    }
    state.listening = true;
    state.interimText = '';
    state.session++;
    notifiedErrorCodes.clear();
    updateStartButton();
    syncControls();
    const langText = state.lang === 'auto' ? '자동 감지' : (state.lang === 'ja-JP' ? '日本語' : 'English');
    setStatus('listening', '듣는 중 · 탭 오디오 (' + langText + ')');
    updateLive();
    acquireWakeLock();
    openTabCapture(state.session);
  }

  function cancelTabStart() {
    state.listening = false;
    state.session++;
    releaseWakeLock();
    updateStartButton();
    syncControls();
    setStatus('idle', '대기 중');
    updateLive();
  }

  async function openTabCapture(session) {
    let stream;
    try {
      // 요구사항: 화면/탭 오디오 공유 (audio + video) — 사용자가 공유 창에서 "탭 오디오 공유" 체크
      stream = await navigator.mediaDevices.getDisplayMedia({ audio: true, video: true });
    } catch (err) {
      if (session !== state.session) return;
      const name = err && err.name;
      if (name === 'NotAllowedError' || name === 'AbortError') {
        toast('화면/탭 공유가 취소되었습니다.', 'info');
      } else {
        toast('화면/탭 공유를 시작하지 못했습니다: ' + ((err && err.message) || name || err), 'error', 5200);
      }
      cancelTabStart();
      return;
    }

    if (session !== state.session) {
      // 공유 창을 고르는 사이에 중지된 경우
      stream.getTracks().forEach((t) => { try { t.stop(); } catch (_) { /* ignore */ } });
      return;
    }

    const audioTracks = stream.getAudioTracks();
    if (!audioTracks.length) {
      stream.getTracks().forEach((t) => { try { t.stop(); } catch (_) { /* ignore */ } });
      cancelTabStart();
      toast('공유한 화면에 오디오가 없습니다. 공유 창에서 화상회의 탭을 고르고 "탭 오디오 공유"(또는 "시스템 오디오 공유")를 꼭 체크해 주세요.', 'error', 7000);
      return;
    }

    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    let audioCtx;
    try {
      audioCtx = new AudioCtx();
    } catch (_) {
      stream.getTracks().forEach((t) => { try { t.stop(); } catch (__) { /* ignore */ } });
      cancelTabStart();
      toast('오디오 처리를 시작하지 못했습니다.', 'error');
      return;
    }
    try { if (audioCtx.state === 'suspended') await audioCtx.resume(); } catch (_) { /* ignore */ }

    const source = audioCtx.createMediaStreamSource(stream);
    const processor = audioCtx.createScriptProcessor(4096, 1, 1);
    const muteGain = audioCtx.createGain();
    muteGain.gain.value = 0; // 회의 소리가 스피커로 다시 나가지 않도록 무음 출력으로 연결

    source.connect(processor);
    processor.connect(muteGain);
    muteGain.connect(audioCtx.destination);

    const capture = {
      session,
      stream,
      audioCtx,
      source,
      processor,
      muteGain,
      sampleRate: audioCtx.sampleRate,
      buffers: [],
      bufferedSamples: 0,
    };
    tabCapture = capture;

    // 브라우저의 "공유 중지" 버튼을 누르면 종료
    const onTrackEnded = () => {
      if (tabCapture && tabCapture.session === session) {
        toast('화면/탭 공유가 종료되어 자막을 멈췄습니다.', 'info');
        stopListening();
      }
    };
    audioTracks.forEach((t) => t.addEventListener('ended', onTrackEnded));

    processor.onaudioprocess = (event) => {
      if (!tabCapture || tabCapture.session !== session) return;
      const input = event.inputBuffer.getChannelData(0);
      const copy = new Float32Array(input.length);
      copy.set(input);
      capture.buffers.push(copy);
      capture.bufferedSamples += copy.length;

      const seconds = capture.bufferedSamples / capture.sampleRate;
      if (seconds < WHISPER_CHUNK_SECONDS) return;

      // 4초가 지났어도 말이 이어지면 최대 5.6초까지 모아서 문장이 덜 잘리게 함
      const tailSamples = Math.min(copy.length, Math.floor(capture.sampleRate * 0.12));
      const tailRms = rmsOfLast(copy, tailSamples);
      if (seconds < WHISPER_MAX_CHUNK_SECONDS && tailRms > SILENCE_RMS_THRESHOLD) return;
      flushChunk(capture);
    };

    toast('탭 오디오를 듣고 있습니다. 회의 소리가 들리면 4초 단위로 자막이 표시됩니다.', 'info', 3200);
  }

  function flushChunk(capture) {
    const chunks = capture.buffers;
    const total = capture.bufferedSamples;
    capture.buffers = [];
    capture.bufferedSamples = 0;
    if (!total) return;

    const merged = new Float32Array(total);
    let offset = 0;
    for (const c of chunks) {
      merged.set(c, offset);
      offset += c.length;
    }
    // 무음 청크는 Whisper로 보내지 않음 (비용 절약 + 환각 방지)
    if (rms(merged) < SPEECH_RMS_THRESHOLD) return;

    const down = downsampleTo16k(merged, capture.sampleRate);
    const wavBlob = encodeWav16(down, TARGET_SAMPLE_RATE);
    enqueueWhisper(capture.session, wavBlob);
  }

  function enqueueWhisper(session, wavBlob) {
    whisperChain = whisperChain.then(async () => {
      if (session !== state.session || !tabCapture) return; // 이미 중지된 세션의 청크는 버림
      try {
        const result = await transcribeWhisper(wavBlob);
        if (session !== state.session || !tabCapture) return;
        if (result && result.text) {
          addEntry(result.text, result.lang);
        }
      } catch (err) {
        if (session !== state.session) return;
        const message = (err && err.message) || 'Whisper 인식에 실패했습니다.';
        const code = err && err.code;
        notifyErrorOnce(message, code);
        if (code === 'openai-auth') {
          stopListening();
        }
      }
    }).catch(() => { /* 체인 유지 */ });
  }

  async function transcribeWhisper(wavBlob) {
    const key = (state.settings.openaiKey || '').trim();
    if (!key) throw appError('OpenAI API 키가 없습니다.', 'openai-auth');

    const lang = state.lang;
    let lastError = null;

    for (let i = whisperModelIndex; i < WHISPER_MODELS.length; i++) {
      const model = WHISPER_MODELS[i];
      const form = new FormData();
      form.append('file', wavBlob, 'chunk.wav');
      form.append('model', model);

      if (model === 'whisper-1') {
        form.append('response_format', 'verbose_json');
        form.append('temperature', '0');
        if (lang === 'en-US') {
          form.append('language', 'en');
          form.append('prompt', WHISPER_PROMPT_EN);
        } else if (lang === 'ja-JP') {
          form.append('language', 'ja');
          form.append('prompt', WHISPER_PROMPT_JA);
        }
        // lang === 'auto' → language 파라미터를 보내지 않아 Whisper가 자동 감지
      } else {
        // gpt-transcribe: json 응답 + languages 배열 + 통합 프롬프트
        form.append('response_format', 'json');
        if (lang === 'en-US') form.append('languages[]', 'en');
        else if (lang === 'ja-JP') form.append('languages[]', 'ja');
        form.append('prompt', lang === 'ja-JP' ? WHISPER_PROMPT_JA : WHISPER_PROMPT_EN);
      }

      let res;
      try {
        res = await fetch(OPENAI_TRANSCRIBE_URL, {
          method: 'POST',
          headers: { 'Authorization': 'Bearer ' + key },
          body: form,
        });
      } catch (_) {
        throw appError('Whisper 서버에 연결하지 못했습니다. 네트워크를 확인해 주세요.', 'network');
      }
      if (!res.ok) {
        const detail = await readErrorDetail(res);
        if (isModelUnavailable(res.status, detail) && i < WHISPER_MODELS.length - 1) {
          lastError = openAIErrorFrom(res.status, detail);
          continue; // whisper-1 이 종료되었으면 gpt-transcribe 로 자동 전환
        }
        throw openAIErrorFrom(res.status, detail);
      }
      whisperModelIndex = i;

      let data;
      try { data = await res.json(); } catch (_) { throw appError('Whisper 응답을 해석하지 못했습니다.', 'openai-api'); }

      let text = '';
      if (Array.isArray(data.segments) && data.segments.length) {
        // 무음 구간에서 Whisper가 만들어내는 환각 문장을 걸러냄
        text = data.segments
          .filter((seg) => !seg || typeof seg.no_speech_prob !== 'number' || seg.no_speech_prob < 0.7)
          .map((seg) => (seg && seg.text) || '')
          .join(' ');
      } else {
        text = data.text || '';
      }
      text = text.replace(/\s+/g, ' ').trim();
      // "[Music]" "(박수)" 같은 비발화 표기 제거
      if (!text || /^[\[\(（].*[\]\)）]$/.test(text)) return { text: '', lang: 'EN' };

      let detected = String(data.language || '').toLowerCase();
      if (!detected && Array.isArray(data.languages) && data.languages.length) {
        detected = String((data.languages[0] && data.languages[0].code) || '').toLowerCase();
      }
      let langLabel = lang === 'ja-JP' ? 'JA' : 'EN';
      if (detected.includes('japan') || detected === 'ja' || detected.indexOf('ja-') === 0 || /[\u3040-\u30ff]/.test(text)) langLabel = 'JA';
      else if (detected.includes('english') || detected === 'en' || detected.indexOf('en-') === 0) langLabel = 'EN';
      return { text, lang: langLabel };
    }

    throw lastError || appError('Whisper 인식 모델을 사용할 수 없습니다.', 'openai-api');
  }

  function stopTabAudio() {
    const cap = tabCapture;
    tabCapture = null;
    if (!cap) return;
    try { cap.processor.onaudioprocess = null; } catch (_) { /* ignore */ }
    try { cap.source.disconnect(); } catch (_) { /* ignore */ }
    try { cap.processor.disconnect(); } catch (_) { /* ignore */ }
    try { cap.muteGain.disconnect(); } catch (_) { /* ignore */ }
    try { cap.stream.getTracks().forEach((t) => t.stop()); } catch (_) { /* ignore */ }
    try { cap.audioCtx.close(); } catch (_) { /* ignore */ }
    cap.buffers = [];
    cap.bufferedSamples = 0;
  }

  /* ============================================================
   * 11. 시작/중지
   * ============================================================ */
  function startListening() {
    if (state.listening) return;
    if (state.inputMode === 'tab') startTabAudio();
    else startMic();
  }

  function stopListening() {
    const wasListening = state.listening;
    state.listening = false;
    state.session++;
    state.interimText = '';
    clearTimeout(recognitionRestartTimer);
    disposeRecognition();
    stopTabAudio();
    releaseWakeLock();
    if (wasListening) {
      updateStartButton();
      syncControls();
      setStatus('idle', '대기 중');
      updateLive();
    }
  }

  function toggleListening() {
    if (state.listening) stopListening();
    else startListening();
  }

  /* ============================================================
   * 12. 설정(모달/드로어)
   * ============================================================ */
  function fillSettingsInputs() {
    el.engineSelect.value = state.settings.engine;
    el.openaiKeyInput.value = state.settings.openaiKey;
    el.geminiKeyInput.value = state.settings.geminiKey;
    el.fallbackCheck.checked = !!state.settings.useFreeFallback;
  }

  function readSettingsFromInputs() {
    const engine = el.engineSelect.value;
    state.settings.engine = VALID_ENGINES.includes(engine) ? engine : 'auto';
    state.settings.openaiKey = el.openaiKeyInput.value.trim();
    state.settings.geminiKey = el.geminiKeyInput.value.trim();
    state.settings.useFreeFallback = el.fallbackCheck.checked;
    persist(STORAGE.settings, state.settings);
    notifiedErrorCodes.clear();
    updateEngineUI();
    updateSourceHint();
    if (state.inputMode === 'tab' && !hasOpenAIKey()) {
      // 탭 오디오 모드는 OpenAI 키가 필수 — 키를 지우면 마이크 모드로
      state.inputMode = 'mic';
      if (state.lang === 'auto') state.lang = 'en-US';
      persist(STORAGE.inputMode, state.inputMode);
      persist(STORAGE.lang, state.lang);
      syncControls();
    }
  }

  function openSettings() {
    fillSettingsInputs();
    el.testResult.hidden = true;
    el.settingsDrawer.classList.add('open');
    el.settingsDrawer.setAttribute('aria-hidden', 'false');
    el.settingsBtn.setAttribute('aria-expanded', 'true');
    el.scrim.hidden = false;
    requestAnimationFrame(() => el.scrim.classList.add('show'));
    el.closeSettingsBtn.focus();
  }

  function closeSettings() {
    el.settingsDrawer.classList.remove('open');
    el.settingsDrawer.setAttribute('aria-hidden', 'true');
    el.settingsBtn.setAttribute('aria-expanded', 'false');
    el.scrim.classList.remove('show');
    setTimeout(() => { el.scrim.hidden = true; }, 220);
    el.settingsBtn.focus();
  }

  function isSettingsOpen() {
    return el.settingsDrawer.classList.contains('open');
  }

  async function runTranslateTest() {
    readSettingsFromInputs();
    const engine = state.activeEngine;
    el.testResult.hidden = false;
    if (engine === 'none') {
      el.testResult.dataset.state = 'error';
      el.testResult.textContent = '지금은 "원문만 보기" 모드입니다. 번역 엔진을 선택해 주세요.';
      return;
    }
    el.testResult.dataset.state = 'pending';
    el.testResult.textContent = '테스트 번역 중…';
    el.testTranslateBtn.disabled = true;
    try {
      const sample = {
        lang: 'EN',
        original: 'Please check the settlement amount and the interchange fee for this month.',
      };
      const out = await translateEntryWith(engine, sample);
      el.testResult.dataset.state = 'ok';
      el.testResult.textContent = '✓ ' + engineName(engine) + ' — “' + out + '”';
    } catch (err) {
      el.testResult.dataset.state = 'error';
      el.testResult.textContent = '✗ ' + ((err && err.message) || '테스트 번역에 실패했습니다.');
    } finally {
      el.testTranslateBtn.disabled = false;
    }
  }

  /* ============================================================
   * 13. 내보내기 (복사 / .md / .txt) & 비우기
   * ============================================================ */
  function buildText() {
    const now = new Date();
    const lines = [];
    lines.push('실시간 미팅 자막 기록');
    lines.push('내보낸 시각: ' + formatDateTime(now));
    lines.push('자막 수: ' + state.entries.length);
    lines.push('');
    for (const e of state.entries) {
      lines.push('[' + formatClock(e.time) + '] ' + e.lang);
      lines.push('원문: ' + oneLine(e.original));
      if (e.status === 'done' && e.translation) lines.push('번역: ' + oneLine(e.translation));
      else if (e.status === 'error') lines.push('번역: (번역 실패)');
      else if (e.status === 'pending') lines.push('번역: (번역 중)');
      lines.push('');
    }
    return lines.join('\n').trimEnd() + '\n';
  }

  function buildMarkdown() {
    const now = new Date();
    const lines = [];
    const langs = [...new Set(state.entries.map((e) => e.lang))];
    lines.push('# 실시간 미팅 자막 기록', '');
    lines.push('- 내보낸 시각: ' + formatDateTime(now));
    lines.push('- 자막 수: ' + state.entries.length);
    if (langs.length) {
      lines.push('- 언어: ' + langs.map((l) => (l === 'JA' ? '日本語 (JA)' : 'English (EN)')).join(', '));
    }
    lines.push('', '---', '');
    for (const e of state.entries) {
      lines.push('#### ' + formatClock(e.time) + ' · ' + e.lang);
      lines.push('- **원문:** ' + oneLine(e.original));
      if (e.status === 'done' && e.translation) lines.push('- **번역:** ' + oneLine(e.translation));
      else if (e.status === 'error') lines.push('- **번역:** _(번역 실패)_');
      else if (e.status === 'pending') lines.push('- **번역:** _(번역 중)_');
      lines.push('');
    }
    return lines.join('\n').trimEnd() + '\n';
  }

  async function copyToClipboard(text) {
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch (_) { /* fallback */ }
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.top = '-1000px';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      ta.remove();
      return ok;
    } catch (_) {
      return false;
    }
  }

  function downloadText(filename, content, mime) {
    const blob = new Blob([content], { type: mime + ';charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  }

  async function handleCopyAll() {
    if (!state.entries.length) return;
    const ok = await copyToClipboard(buildText());
    toast(ok ? '전체 대화를 클립보드에 복사했습니다.' : '복사에 실패했습니다.', ok ? 'success' : 'error');
  }

  function handleDownloadMd() {
    if (!state.entries.length) return;
    downloadText('meeting-subtitle-' + fileStamp(new Date()) + '.md', buildMarkdown(), 'text/markdown');
  }

  function handleDownloadTxt() {
    if (!state.entries.length) return;
    downloadText('meeting-subtitle-' + fileStamp(new Date()) + '.txt', buildText(), 'text/plain');
  }

  function handleClearLog() {
    if (!state.entries.length) return;
    if (!window.confirm('대화 로그를 모두 비울까요? 이 작업은 되돌릴 수 없습니다.')) return;
    state.entries = [];
    cardRefs.clear();
    el.logList.querySelectorAll('.card').forEach((node) => node.remove());
    renderLogMeta();
    updateLive();
    toast('대화 로그를 비웠습니다.', 'info');
  }

  /* ============================================================
   * 14. 테마 · 글자 크기 · 원문 표시 · 언어 · 입력 소스
   * ============================================================ */
  function setTheme(theme) {
    state.theme = theme === 'light' ? 'light' : 'dark';
    el.html.dataset.theme = state.theme;
    persist(STORAGE.theme, state.theme);
    const isDark = state.theme === 'dark';
    el.themeToggle.textContent = isDark ? '☀' : '☾';
    el.themeToggle.setAttribute('aria-label', isDark ? '라이트 테마로 전환' : '다크 테마로 전환');
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', isDark ? '#070b14' : '#eef2f8');
  }

  function setFontSize(size) {
    state.fontSize = ['normal', 'large', 'xlarge'].includes(size) ? size : 'normal';
    el.html.dataset.fontSize = state.fontSize;
    persist(STORAGE.fontSize, state.fontSize);
    syncControls();
  }

  function setShowOriginal(value) {
    state.showOriginal = !!value;
    persist(STORAGE.showOriginal, state.showOriginal);
    syncControls();
    updateLive();
  }

  function setInputMode(mode) {
    if (state.listening) return;
    if (mode === 'tab' && !hasOpenAIKey()) {
      toast('탭 오디오(Whisper) 모드는 OpenAI API 키가 필요합니다. 키를 입력한 뒤 다시 선택해 주세요.', 'warn', 5200);
      openSettings();
      return;
    }
    state.inputMode = mode === 'tab' ? 'tab' : 'mic';
    if (state.inputMode === 'mic' && state.lang === 'auto') state.lang = 'en-US';
    persist(STORAGE.inputMode, state.inputMode);
    persist(STORAGE.lang, state.lang);
    syncControls();
    updateLive();
  }

  function setLang(lang) {
    if (state.listening) return;
    if (!['en-US', 'ja-JP', 'auto'].includes(lang)) return;
    if (lang === 'auto' && state.inputMode !== 'tab') {
      toast('자동 감지는 탭 오디오(Whisper) 모드에서만 사용할 수 있습니다.', 'info');
      return;
    }
    state.lang = lang;
    persist(STORAGE.lang, state.lang);
    syncControls();
  }

  /* ============================================================
   * 15. 초기화 & 이벤트 연결
   * ============================================================ */
  function cacheDom() {
    el.html = document.documentElement;
    el.stage = $('stage');
    el.statusPill = $('statusPill');
    el.statusText = $('statusText');
    el.engineChip = $('engineChip');
    el.liveOriginal = $('liveOriginal');
    el.liveTranslation = $('liveTranslation');
    el.startBtn = $('startBtn');
    el.startIcon = $('startIcon');
    el.startLabel = $('startLabel');
    el.inputModeGroup = $('inputModeGroup');
    el.langGroup = $('langGroup');
    el.fontGroup = $('fontGroup');
    el.showOriginalToggle = $('showOriginalToggle');
    el.showOriginalText = $('showOriginalText');
    el.sourceHint = $('sourceHint');
    el.logCount = $('logCount');
    el.copyBtn = $('copyBtn');
    el.mdBtn = $('mdBtn');
    el.txtBtn = $('txtBtn');
    el.clearBtn = $('clearBtn');
    el.logList = $('logList');
    el.logEmpty = $('logEmpty');
    el.scrim = $('scrim');
    el.settingsDrawer = $('settingsDrawer');
    el.settingsBtn = $('settingsBtn');
    el.closeSettingsBtn = $('closeSettingsBtn');
    el.themeToggle = $('themeToggle');
    el.engineSelect = $('engineSelect');
    el.activeEngineLabel = $('activeEngineLabel');
    el.openaiKeyInput = $('openaiKeyInput');
    el.geminiKeyInput = $('geminiKeyInput');
    el.fallbackCheck = $('fallbackCheck');
    el.testTranslateBtn = $('testTranslateBtn');
    el.clearKeysBtn = $('clearKeysBtn');
    el.testResult = $('testResult');
    el.toastStack = $('toastStack');
  }

  function loadPersisted() {
    const saved = loadJson(STORAGE.settings, {});
    const settings = { ...DEFAULT_SETTINGS };
    if (saved && typeof saved === 'object') {
      if (VALID_ENGINES.includes(saved.engine)) settings.engine = saved.engine;
      if (typeof saved.openaiKey === 'string') settings.openaiKey = saved.openaiKey;
      if (typeof saved.geminiKey === 'string') settings.geminiKey = saved.geminiKey;
      if (typeof saved.useFreeFallback === 'boolean') settings.useFreeFallback = saved.useFreeFallback;
    }
    state.settings = settings;

    const savedTheme = loadJson(STORAGE.theme, 'dark');
    state.theme = savedTheme === 'light' ? 'light' : 'dark';

    const savedFont = loadJson(STORAGE.fontSize, 'normal');
    state.fontSize = ['normal', 'large', 'xlarge'].includes(savedFont) ? savedFont : 'normal';

    const savedOrig = loadJson(STORAGE.showOriginal, true);
    state.showOriginal = savedOrig !== false;

    const savedMode = loadJson(STORAGE.inputMode, 'mic');
    state.inputMode = savedMode === 'tab' && hasOpenAIKey() ? 'tab' : 'mic';

    const savedLang = loadJson(STORAGE.lang, 'en-US');
    state.lang = ['en-US', 'ja-JP', 'auto'].includes(savedLang) ? savedLang : 'en-US';

    if (state.inputMode === 'mic' && state.lang === 'auto') state.lang = 'en-US';
  }

  function bindEvents() {
    el.startBtn.addEventListener('click', toggleListening);

    el.inputModeGroup.addEventListener('click', (event) => {
      const btn = event.target.closest('[data-input-mode]');
      if (btn) setInputMode(btn.dataset.inputMode);
    });

    el.langGroup.addEventListener('click', (event) => {
      const btn = event.target.closest('[data-lang]');
      if (btn) setLang(btn.dataset.lang);
    });

    el.fontGroup.addEventListener('click', (event) => {
      const btn = event.target.closest('[data-size]');
      if (btn) setFontSize(btn.dataset.size);
    });

    el.showOriginalToggle.addEventListener('click', () => setShowOriginal(!state.showOriginal));
    el.themeToggle.addEventListener('click', () => setTheme(state.theme === 'dark' ? 'light' : 'dark'));

    el.settingsBtn.addEventListener('click', openSettings);
    el.engineChip.addEventListener('click', openSettings);
    el.closeSettingsBtn.addEventListener('click', closeSettings);
    el.scrim.addEventListener('click', closeSettings);

    el.engineSelect.addEventListener('change', readSettingsFromInputs);
    el.openaiKeyInput.addEventListener('input', readSettingsFromInputs);
    el.geminiKeyInput.addEventListener('input', readSettingsFromInputs);
    el.fallbackCheck.addEventListener('change', readSettingsFromInputs);

    el.settingsDrawer.querySelectorAll('[data-reveal]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const input = $(btn.dataset.reveal);
        if (!input) return;
        const show = input.type === 'password';
        input.type = show ? 'text' : 'password';
        btn.textContent = show ? '숨기기' : '보기';
        btn.setAttribute('aria-label', show ? '키 숨기기' : '키 보기');
      });
    });

    el.testTranslateBtn.addEventListener('click', runTranslateTest);

    el.clearKeysBtn.addEventListener('click', () => {
      if (!hasOpenAIKey() && !hasGeminiKey()) {
        toast('삭제할 API 키가 없습니다.', 'info');
        return;
      }
      if (!window.confirm('저장된 OpenAI / Gemini API 키를 이 브라우저에서 삭제할까요?')) return;
      el.openaiKeyInput.value = '';
      el.geminiKeyInput.value = '';
      el.openaiKeyInput.type = 'password';
      el.geminiKeyInput.type = 'password';
      el.settingsDrawer.querySelectorAll('[data-reveal]').forEach((btn) => {
        btn.textContent = '보기';
        btn.setAttribute('aria-label', '키 보기');
      });
      readSettingsFromInputs();
      el.testResult.hidden = true;
      toast('저장된 API 키를 삭제했습니다.', 'success');
    });

    el.copyBtn.addEventListener('click', handleCopyAll);
    el.mdBtn.addEventListener('click', handleDownloadMd);
    el.txtBtn.addEventListener('click', handleDownloadTxt);
    el.clearBtn.addEventListener('click', handleClearLog);

    el.logList.addEventListener('scroll', () => {
      const gap = el.logList.scrollHeight - el.logList.scrollTop - el.logList.clientHeight;
      autoScroll = gap < 90;
    });

    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && isSettingsOpen()) closeSettings();
    });
  }

  function init() {
    cacheDom();
    loadPersisted();

    setTheme(state.theme);
    el.html.dataset.fontSize = state.fontSize;
    fillSettingsInputs();
    syncControls();
    renderLogMeta();
    updateStartButton();
    setStatus('idle', '대기 중');
    updateLive();
    bindEvents();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

  /* 페이지 로드 확인·자동 점검용 최소 디버그 핸들 (콘솔에서만 사용) */
  window.__lmsDebug = {
    addEntry: (text, lang) => addEntry(text, lang || 'EN'),
    getState: () => ({
      engine: state.activeEngine,
      inputMode: state.inputMode,
      lang: state.lang,
      listening: state.listening,
      speechSupported: !!SpeechRecognitionCtor,
      entries: state.entries.map((e) => ({
        time: formatClock(e.time),
        lang: e.lang,
        original: e.original,
        translation: e.translation,
        status: e.status,
        error: e.error,
      })),
    }),
  };
})();
