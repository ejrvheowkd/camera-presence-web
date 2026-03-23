# Camera Presence Web

브라우저에서 노트북 카메라를 사용해 사람의 존재 여부를 감지하고, 상태 변화와 기록 시간을 저장하는 정적 웹앱입니다.

## 기술 스택

- HTML
- CSS
- Vanilla JavaScript
- Browser MediaDevices API (`getUserMedia`)
- FaceDetector API (브라우저 지원 시)
- TensorFlow.js
- COCO-SSD (`@tensorflow-models/coco-ssd`)
- `localStorage`
- AWS Amplify Hosting

## 주요 기능

- 브라우저 카메라 시작 / 중지
- 사람 있음 / 사람 없음 상태 감지
- 얼굴 감지 + 사람 감지 + 배경 비교 기반 하이브리드 판정
- 최근 카메라 시작 시점부터 기록 시작 시간과 누적 기록 시간 표시
- 사람 있음 / 사람 없음 누적 시간과 퍼센트 시각화
- 이벤트 로그 저장
  - 카메라 시작
  - 카메라 중지
  - 상태 변경
- 브라우저 `localStorage` 기반 로그 유지
- JSON 로그 내보내기

## 감지 방식

이 앱은 단순 움직임 감지 대신 여러 신호를 조합해 사람 존재 여부를 판단합니다.

1. 브라우저가 `FaceDetector` API를 지원하면 얼굴 감지를 우선 사용합니다.
2. TensorFlow.js와 COCO-SSD를 이용해 사람(`person`) 객체 감지를 시도합니다.
3. 영상 프레임을 저해상도 블록 평균 색상으로 변환해 배경과 비교합니다.
4. 단일 프레임으로 즉시 상태를 바꾸지 않고, 일정 시간 연속 조건을 만족할 때 상태를 전환합니다.

## 배포

이 프로젝트는 정적 웹앱이므로 AWS Amplify Hosting에 바로 배포할 수 있습니다.

- GitHub 저장소 연결 후 자동 배포 가능
- HTTPS 환경에서 카메라 권한 사용 가능

## 주의사항

- 실제 배포 환경에서는 `HTTPS`를 사용해야 합니다.
- 영상 원본은 서버에 저장하지 않고, 상태와 시간 정보만 기록합니다.
- 외부 CDN(TensorFlow.js, COCO-SSD) 로딩 상태에 따라 초기 감지 준비 시간이 달라질 수 있습니다.
- 브라우저 탭이 백그라운드로 가거나 닫히면 감지가 중단될 수 있습니다.
