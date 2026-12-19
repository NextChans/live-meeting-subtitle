# 🌐 실시간 미팅 자막 — Live Meeting Subtitle

해외 가맹점 미팅에서 **영어·일본어로 오가는 말을 실시간으로 인식해 큰 한국어 자막으로 보여 주는 정적 웹 앱**입니다.
PG·핀테크 비즈니스 문맥(가맹점·매입사·정산·교환수수료·차지백 등)에 맞춘 번역을 지원하며, 빌드 과정 없이 브라우저에서 바로 동작합니다.

- **저장소**: https://github.com/NextChans/live-meeting-subtitle
- **Vercel 배포 (주 배포 경로, 라이브)**: https://live-meeting-subtitle.vercel.app/ — GitHub 저장소를 Import하면 별도 빌드 설정 없이(0-config 정적 배포) 그대로 배포됩니다. → [Vercel에서 Import](https://vercel.com/new/clone?repository-url=https://github.com/NextChans/live-meeting-subtitle)
- **GitHub Pages (참고용)**: 저장소 **Settings → Pages → Source: Deploy from a branch → `main` / `(root)` → Save** 로 켜면 https://nextchans.github.io/live-meeting-subtitle/ 에서 동일하게 동작합니다. (GitHub 저장소에 포함된 `vercel.json`은 Pages에 영향 없음)

> PC(Chrome / Edge)에서는 화상회의 창 옆에 나란히 띄워 두고, iPhone(Safari)에서는 마이크를 들고 다니며 사용할 수 있습니다.

---

## ✨ 주요 기능

| 기능 | 설명 |
| --- | --- |
| 🎙 **마이크 실시간 인식** | Web Speech API(`SpeechRecognition` / `webkitSpeechRecognition`, `continuous=true`, `interimResults=true`)로 말하는 중인 원문(interim)과 확정 문장을 실시간 표시 |
| 🖥 **탭 오디오(Whisper) 모드** | PC Chrome/Edge + OpenAI 키가 있으면 `getDisplayMedia({audio:true, video:true})`로 **화상회의 탭 소리를 직접 캡처**해 4초 단위 오디오 청크를 `whisper-1`로 인식 (언어 자동 감지 지원) |
| 🇰🇷 **한국어 번역 4가지** | OpenAI `gpt-4o-mini` / Google Gemini `gemini-3.6-flash` / 무료 공개 번역 MyMemory(키 불필요) / 원문만 보기 |
| 🖥 **라이브 자막** | 현재 말하는 원문 + 가장 최근 한국어 번역을 초대형 폰트로 표시. 글자 크기 **보통/크게/초대형**, 원문 표시 **켬/끔** |
| 📜 **대화 로그** | 시간(HH:MM:SS) · 언어 배지(EN/JA) · 원문 · 한국어 번역이 카드로 쌓이고 자동 스크롤. 실패한 번역은 카드에서 **다시 시도** |
| 📤 **회의록 내보내기** | 전체 대화 **복사**, **`.md` / `.txt` 파일 다운로드**, 로그 비우기 |
| 🌗 **테마** | 시인성 높은 다크 테마 기본, 라이트/다크 전환 (설정은 브라우저에 저장) |
| 🔒 **키 보관** | API 키는 서버를 거치지 않고 브라우저 `localStorage`에만 저장 |

---

## 🚀 사용 방법

### 1) API 키 없이 바로 쓰기 (가장 빠른 시작)

1. Chrome · Edge · Safari 최신 버전(PC/iPhone 모두)에서 Vercel 배포 URL(또는 GitHub Pages URL)을 엽니다.
2. 언어에서 **English** 또는 **日本語**를 고르고 **▶ 자막 시작**을 누릅니다.
3. 주소창에 뜨는 **마이크 권한을 허용**하면 말하는 내용이 원문(interim) → 한국어 자막으로 표시됩니다.
4. 번역은 **무료 공개 번역(MyMemory)** 이 자동으로 사용되고, 모든 대화가 오른쪽(모바일은 아래) 로그에 카드로 쌓입니다.

> 💡 무료 번역(MyMemory)은 하루 사용량 한도가 있고 결제·금융 용어 정확도가 낮습니다. **중요한 미팅에서는 아래 2)의 API 키를 연결**하는 것을 권장합니다.

### 2) OpenAI 또는 Gemini API 키 연결 (고정확도 비즈니스 번역)

1. 오른쪽 위 **⚙ 설정**을 엽니다.
2. **OpenAI API Key**(`sk-...`, [발급](https://platform.openai.com/api-keys)) 또는 **Gemini API Key**(`AIza...`, [발급](https://aistudio.google.com/apikey))를 붙여넣습니다.
3. 번역 엔진은 기본 **자동**으로 두면 키가 있는 AI 엔진이 우선 사용됩니다(OpenAI → Gemini → 무료 번역 순). 특정 엔진을 고정하려면 목록에서 직접 선택하세요.
4. **번역 테스트** 버튼으로 연결을 확인할 수 있습니다.

- **OpenAI** 키 하나로 `gpt-4o-mini` 번역과 탭 오디오 `whisper-1` 인식이 **함께** 사용됩니다.
- **Gemini** 키는 `gemini-3.6-flash` 번역에 사용됩니다. (기존 `gemini-2.0-flash`는 Google이 2026-06-01에 종료해, 공식 권장 대체 모델인 `gemini-3.6-flash`를 사용합니다. 사용할 수 없으면 `gemini-3.8-flash` → `gemini-3.5-flash-lite` 로 자동 전환됩니다)
- **모델 자동 전환**: `gpt-4o-mini`는 2027-01-14, `whisper-1`은 2027-02-26 종료 예정입니다. 제공자가 모델을 종료해 오류를 돌려주면 앱이 `gpt-6-luna`(번역) · `gpt-transcribe`(탭 오디오 인식)로 자동 전환해 계속 동작합니다.
- 두 엔진 모두 직전 2개 문장의 맥락과 결제·핀테크 용어집(가맹점, 매입사, 정산, 교환수수료, 차지백 등)을 프롬프트에 반영해 자연스러운 한국어 자막을 만듭니다.
- 키는 이 브라우저의 `localStorage`에만 저장되며, 번역 요청은 브라우저에서 OpenAI / Google로 **직접** 전송됩니다.

### 3) PC 화상회의 탭 오디오 모드 (Whisper — 상대방 목소리를 직접 인식)

Zoom · Google Meet · Microsoft Teams 등 **PC 화상회의의 상대방 소리를 직접 받아 적고 싶을 때** 사용합니다. (PC Chrome / Edge 전용, OpenAI API 키 필요)

1. **⚙ 설정**에서 OpenAI API 키를 입력합니다.
2. 입력 소스에서 **🖥 탭 오디오 Whisper**를 선택합니다. (키가 없으면 선택 시 설정 창이 열립니다)
3. 언어에서 **English / 日本語 / 자동 감지** 중 하나를 고릅니다.
4. **▶ 자막 시작**을 누르면 브라우저의 **화면/탭 공유 선택 창**이 열립니다.
5. 공유 대상에서 **화상회의가 열려 있는 탭**을 고르고, 아래의 **"탭 오디오 공유"** 체크박스를 반드시 켠 뒤 **공유**를 누릅니다.
   - 회의 앱(Zoom/Teams 설치 앱)을 쓰는 경우 **"전체 화면 공유" + "시스템 오디오 공유"**를 선택하면 됩니다. (OS·브라우저 버전에 따라 메뉴 이름이 조금 다를 수 있습니다)
6. 공유가 시작되면 상대방의 말이 **4초 단위 오디오 청크**로 `whisper-1`에 전송되어 원문 인식 → 한국어 번역 순으로 표시됩니다.
   - 말이 이어지면 문장이 덜 잘리도록 최대 5.6초까지 모아 전송하고, 무음 청크는 API로 보내지 않습니다.
7. 브라우저 상단의 **"공유 중지"**를 누르거나 앱의 **■ 중지**를 누르면 자막이 멈춥니다.

### 4) iPhone(Safari)에서 사용하기

- Safari에서 URL을 열고 **▶ 자막 시작** → 마이크 권한 허용. 화면을 꺼 두지 않도록 자막이 켜져 있는 동안 화면 자동 잠금을 막아 줍니다(Wake Lock 지원 기기).
- iOS Safari는 마이크 음성 인식 세션 길이에 제한이 있어, 세션이 끊기면 앱이 자동으로 다시 시작을 시도합니다. 다시 시작되지 않으면 **▶ 자막 시작**을 한 번 더 눌러 주세요.
- 탭 오디오(Whisper) 모드는 PC Chrome/Edge 전용입니다(iPhone Safari는 화면/탭 오디오 공유를 지원하지 않음).

### 5) 회의록 내보내기

대화 로그 오른쪽 위 버튼:

- **전체 복사**: 시간·언어·원문·번역을 텍스트로 클립보드에 복사
- **.md**: `meeting-subtitle-YYYYMMDD-HHMM.md` 파일로 다운로드 (회의록/노션 정리에 좋음)
- **.txt**: `meeting-subtitle-YYYYMMDD-HHMM.txt` 파일로 다운로드
- **비우기**: 대화 로그 전체 삭제 (확인 후 실행)

---

## 🧭 사용 팁

- **글자 크기**: 회의실에서 멀리서 보려면 글자 크기를 **초대형**으로. 라이브 자막 글자만 커집니다.
- **원문 표시 끄기**: 한국어 자막만 크게 보고 싶으면 **원문 표시** 스위치를 끕니다.
- **자동 감지**: 탭 오디오(Whisper) 모드에서만 나타나는 옵션으로, 영어/일본어를 섞어 쓰는 미팅에 좋습니다.
- **언어 전환**: 마이크 모드는 한 번에 한 언어(English/日本語)만 인식합니다. 언어는 중지 후 바꿀 수 있습니다.
- **화상회의 소리 + 내 목소리**: 탭 오디오 모드는 공유된 탭/시스템 소리를 인식하므로 내 목소리는 들어가지 않습니다. 내 목소리도 필요하면 마이크 모드를 쓰거나, 내 발언은 마이크 모드로 따로 받아 적으세요.

---

## 🚢 배포 구조 (Vercel 주 경로 · GitHub Pages 참고용)

빌드 과정이 없는 순수 정적 사이트라서 루트에 있는 파일 4개(`index.html`, `style.css`, `app.js`, `README.md`)만으로 동작합니다.

### Vercel (주 배포 경로)

1. [Vercel 대시보드](https://vercel.com/new)에서 GitHub 저장소 `NextChans/live-meeting-subtitle`을 **Import**합니다.
2. Framework Preset: **Other**, Build Command: 없음(비워 둠), Output Directory: 없음(비워 둠), Root Directory: `./` 그대로 둡니다.
3. **Deploy**를 누르면 별도 설정 없이 정적 파일로 바로 배포됩니다.

루트의 `vercel.json`은 0-config 정적 배포와 호환되는 최소 설정만 담고 있습니다: `cleanUrls`와 보안/캐시 헤더(`X-Content-Type-Options`, `Referrer-Policy`, `X-Frame-Options`, `Permissions-Policy` — 마이크·화면 공유 허용, `Cache-Control` 재검증).

### GitHub Pages (참고용)

- 저장소 **Settings → Pages**에서 Source를 **Deploy from a branch → `main` / `(root)`**로 지정하면 https://nextchans.github.io/live-meeting-subtitle/ 에서 동일하게 동작합니다.
- Pages와 Vercel 모두 HTTPS를 제공하므로 마이크(`getUserMedia`)와 화면 공유(`getDisplayMedia`)가 정상 동작합니다. (로컬에서 쓸 때도 `localhost`가 아니면 HTTPS가 필요합니다)

### 파일 구조

```
live-meeting-subtitle/
├── index.html      # 화면 마크업 (라이브 자막 · 컨트롤 · 대화 로그 · 설정 드로어)
├── style.css       # 다크/라이트 테마, 반응형(PC/모바일) 스타일
├── app.js          # 음성 인식 · Whisper 청크 · 번역 · 내보내기 로직 (의존성 없음)
├── vercel.json     # 정적 서빙용 최소 설정 + 보안/캐시 헤더
└── README.md       # 이 문서
```

외부 라이브러리·프레임워크·빌드 도구를 사용하지 않으며, API 키도 저장소에 포함되지 않습니다.

---

## 🔐 프라이버시 · 비용 · 주의 사항

- **API 키 저장 위치**: 입력한 키는 이 브라우저의 `localStorage`에만 저장됩니다. 이 앱에는 백엔드가 없으며 키를 어디로도 전송하지 않습니다. 번역·인식 요청은 브라우저에서 OpenAI / Google / MyMemory API로 직접 전송됩니다.
- **공용 PC 주의**: 다른 사람과 함께 쓰는 컴퓨터에서는 사용 후 **설정 → 저장된 키 삭제**를 눌러 주세요.
- **사용량 과금**: OpenAI(`gpt-4o-mini`, `whisper-1`) · Gemini(`gemini-3.6-flash`) API는 각 계정의 사용량만큼 요금이 발생합니다. 탭 오디오 모드는 4초마다 청크를 전송하므로 마이크 모드보다 사용량이 많습니다.
- **무료 번역(MyMemory)**: 별도 키 없이 쓸 수 있지만 일일 무료 사용량 한도가 있고, 결제·금융 전문 용어 정확도가 낮습니다. 한도를 초과하면 카드에 "번역 실패"가 표시되며, 설정에서 OpenAI/Gemini 키를 입력하면 계속 번역됩니다.
- **음성 인식 품질**: 마이크 모드(Web Speech API)는 Chrome에서는 인터넷 연결이 필요하고, 조용한 환경일수록 정확합니다. 탭 오디오 모드(Whisper)는 회의 오디오를 직접 받아 더 깨끗한 인식이 가능합니다.

---

## 🧩 브라우저 지원

| 브라우저 | 마이크 모드 (Web Speech API) | 탭 오디오(Whisper) 모드 | 비고 |
| --- | --- | --- | --- |
| PC Chrome | ✅ | ✅ | 탭/시스템 오디오 공유 지원 |
| PC Edge | ✅ | ✅ | Chrome과 동일 |
| iPhone Safari | ✅ (iOS 14.5+) | ❌ | 세션 제한으로 자동 재시작, 중지 시 다시 시작 버튼 |
| Mac Safari | ✅ | ⚠️ 제한적 | 오디오 공유 미지원 버전 있음 → 마이크 모드 권장 |
| Firefox | ❌ | ⚠️ 제한적 | 마이크 모드는 Chrome/Edge/Safari 권장 |

---

## 🛠 문제 해결

- **"마이크 권한이 없거나 음성 인식 세션이 종료되었습니다"** → 주소창 왼쪽 자물쇠(사이트 설정)에서 마이크를 허용한 뒤 **▶ 자막 시작**을 다시 누르세요.
- **"공유한 화면에 오디오가 없습니다"** → 공유 창에서 **탭**을 골랐는지, 아래 **"탭 오디오 공유"** 체크박스를 켰는지 확인하세요.
- **"무료 번역(MyMemory) 한도를 초과했습니다"** → 설정(⚙)에서 OpenAI 또는 Gemini 키를 입력하거나, 번역 엔진을 "원문만 보기"로 바꾸세요.
- **"OpenAI API 키가 올바르지 않습니다 (401)"** → 키를 다시 복사해 붙여넣고, OpenAI 계정에 크레딧이 남아 있는지 확인하세요.
- **탭 오디오 모드에서 자막이 늦게 나옴** → 4초 청크 단위 인식 + 번역이라 말이 끝난 뒤 약 1~3초 뒤에 표시됩니다. 말을 이어 가면 청크가 최대 5.6초까지 늘어날 수 있습니다.

---

## 🪪 라이선스

개인 업무·미팅용으로 제작된 내부 도구입니다. (`NextChans`)
