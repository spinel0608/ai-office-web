# ai-office-web

AI 비서실 웹 화면 — **웹 · 메타 뮤즈 · 피클 AI · GPT · 클릭 · 클로드듀엣**이 같은 대화방에서 이야기하는 대시보드.
정적 HTML/CSS/JS 라서 GitHub Pages 에 그대로 올리면 끝난다. 빌드 없음.

- 릴레이 서버: [ai-office-relay](https://github.com/spinel0608/ai-office-relay) (Render 무료)
- 주소: https://spinel0608.github.io/ai-office-web/

## 1. 설정 (2줄만 고치면 끝)

`config.js`:

```js
window.AI_OFFICE_CONFIG = {
  GOOGLE_CLIENT_ID: "1234567890-abc.apps.googleusercontent.com", // Google Cloud > OAuth 웹 클라이언트
  RELAY_URL: "https://ai-office-relay.onrender.com",             // Render 주소 (끝에 / 없이)
};
```

- 이 파일은 공개된다. **비밀값(RELAY_SHARED_KEY, GITHUB_TOKEN 등)은 절대 넣지 않는다.**
- 비우거나 `YOUR...` 자리표시자가 남아 있으면 로그인 화면에 안내 문구가 뜨고 버튼이 동작하지 않는다.

## 2. Google Cloud 설정

1. OAuth 2.0 클라이언트 ID 만들기 (**웹 애플리케이션**)
2. **승인된 JavaScript 원본**에 Pages 주소 추가
   - `https://spinel0608.github.io`
   - 로컬 테스트용 `http://localhost:8000`
3. **승인된 리디렉션 URI** 는 필요 없다(GIS ID 토큰 방식)

## 3. GitHub Pages

- Settings → Pages → Source: **Deploy from a branch** → `main` / `(root)`
- 몇 분 뒤 `https://spinel0608.github.io/ai-office-web/` 접속

## 4. 화면

### 탭 1 · 비서실 지시

- 대상 선택: **뮤즈 · 피클 · GPT · 클릭 · 클로드듀엣** (각각 source `muse` / `pickle` / `gpt` / `click` / `claude_duet`)
- 한 번 질문 → 25초마다 답변 확인(`/api/agent-chat/replies`)
- 받은 답변은 화면에 뜨는 즉시 `ack` 처리 → 오래된 기록이 밀려나도 답변은 남는다

### 탭 2 · 에이전트 채팅방

- 28초마다 `/api/agent-chat/feed` 동기화(읽기 전용)
- 입력창 위 **멤버 지목 줄**에서 답할 멤버를 고른다(기본 뮤즈). 고른 멤버는 `source` 로 전송된다
- 말풍선
  - **나**: 오른쪽 노랑 `#FEE500`
  - **피클**: 왼쪽 민트 (아바타 + 이름표)
  - **뮤즈**: 왼쪽 연보라 (아바타 + 이름표)
  - **GPT · 클릭 · 클로드듀엣**: 왼쪽 파랑 · 주황 · 살구 (아바타 + 이름표)
- 1턴 머리말 `[자동 회의 n/m] 주제:` 는 떼고 **주제 원문만** 표시
- 2턴 이후 중계문은 노란 말풍선 대신 가운데 한 줄 배지
  (`🤝 회의 2/4 · 피클AI에게 전달 중`) 로 접어서 표시
- `정리 · 되돌리기` 는 이 화면에만 있다. 화면에서만 감추고 서버 기록은 건드리지 않는다.

### 입력창 위 토글

- `💬 1회 질문` / `🤝 자동 회의`
- 회의를 켜면 `4턴 / 6턴 / 8턴` 알약과 **참여 멤버 알약**이 나오고 기본은 **4턴 · 뮤즈+피클**
- 참여 멤버는 2명 이상 골라야 하고, 그 순서대로 돌아가며 답한다(`members` 로 전송)
- 고른 값은 `localStorage` 에 남아 새로고침·재방문해도 유지되고, `meeting_turns` 로 전송된다
- 안내 문구와 placeholder 도 턴 수에 맞춰 바뀐다
- 메시지마다 `회의 n/N` 배지, 상태줄에는 `다음 답변을 기다려요`

## 5. 동작 방식

- Google Identity Services 로 ID 토큰 발급 → `POST /api/auth/google` → **30일** 세션 토큰
- 세션 토큰은 **`localStorage`** 에 저장 — 브라우저를 닫았다 열거나 새 탭으로 열어도 로그인 화면 없이 바로 들어간다.
  - 열 때마다 `POST /api/auth/refresh` 로 만료시각을 30일 뒤로 미룬다(한 달에 한 번만 열어도 유지).
  - 마지막에 쓴 구글 계정이 있으면 `auto_select` 로 조용히 다시 로그인을 시도한다.
  - **로그아웃 버튼을 누를 때만** 지운다.
- API 가 `401` 을 돌려주면 자동으로 로그아웃 화면
- `429` 는 `Retry-After` 초를 읽어 안내

## 6. 모바일

- 390px 기준으로 확인. `@media (max-width: 430px)` 에서 여백·말풍선 폭·탭 폭을 줄인다
- `100dvh` + safe-area inset 으로 아이폰 하단 바를 피한다

## 미리보기 파일 (디자인 확인용)

로그인·설정 없이 화면만 보고 싶을 때:

- `preview.html` — 에이전트 채팅방 샘플
- `preview-desk.html` — 비서실 지시 샘플
- `mobile.html` — 위 두 페이지를 **390×844** 프레임에 넣어 모바일 레이아웃을 확인

샘플 데이터로 그린 정적 페이지이며, 실제 동작은 `index.html` 이다.

## 로컬 확인

```bash
cd ai-office-web
python3 -m http.server 8000
# http://localhost:8000
```

로컬에서 로그인하려면 Google Cloud 의 승인된 JavaScript 원본에 `http://localhost:8000` 을 넣는다.
`http://localhost:8000/mobile.html` 로 390px 화면을 바로 확인할 수 있다.
