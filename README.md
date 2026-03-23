# Camera Presence Web

노트북 카메라를 웹페이지에 연결하고, 사람이 앞에 있는지 여부를 시간 로그로 남기는 간단한 정적 웹앱입니다.

## 기능

- 브라우저 카메라 연결
- 현재 상태 표시: 사람 있음 / 사람 없음
- 이벤트 로그 저장: 카메라 시작, 카메라 중지, 상태 변경
- 브라우저 `localStorage` 기반 로그 유지
- JSON 로그 내보내기

## 실행 방법

정적 파일이지만 카메라 권한은 보통 `HTTPS` 또는 `localhost`에서만 동작합니다. 아래처럼 로컬 서버로 실행하세요.

### Python

```bash
cd /Users/kyungheonahn/development/camera-presence-web
python3 -m http.server 8080
```

브라우저에서 `http://localhost:8080` 접속

### Node

```bash
cd /Users/kyungheonahn/development/camera-presence-web
npx serve .
```

## 감지 방식

1. 브라우저가 `FaceDetector` API를 지원하면 얼굴 감지를 사용합니다.
2. 지원하지 않으면 프레임 간 차이를 비교하는 움직임 감지로 대체합니다.

움직임 감지는 조명 변화나 카메라 흔들림에 영향을 받을 수 있으므로, 정확도가 아주 높아야 하면 이후에 MediaPipe 또는 TensorFlow.js 기반 감지 모델로 교체하는 것을 권장합니다.

## 배포 시 주의사항

- 실제 배포 환경에서는 `HTTPS`를 사용해야 합니다.
- 영상 원본을 서버에 저장하지 않고, 상태와 시간만 저장하면 개인정보 부담을 줄일 수 있습니다.
- 탭이 닫히거나 브라우저가 백그라운드에서 중지되면 감지도 멈출 수 있습니다.
