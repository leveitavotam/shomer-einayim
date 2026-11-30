# רכיבים של צד שלישי

התוסף עצמו מופץ ברישיון MIT (ראו `LICENSE`). חבילת התוסף כוללת גם את הרכיבים הבאים, כל אחד ברישיון שלו:

| רכיב | שימוש | רישיון | מקור |
|---|---|---|---|
| MediaPipe Tasks Vision (`vendor/mediapipe/`) | הרצת המודלים בדפדפן | Apache-2.0 | https://www.npmjs.com/package/@mediapipe/tasks-vision |
| EfficientDet-Lite0 (`models/object_detector.tflite`) | זיהוי דמויות אדם | Apache-2.0 | https://huggingface.co/litert-community/MediaPipe-ObjectDetector-EfficientDet-Lite0 |
| BlazeFace short range (`models/face_detector.tflite`) | זיהוי פנים | Apache-2.0 | https://huggingface.co/litert-community/MediaPipe-FaceDetector-BlazeFace-Short-Range |

נוסח רישיון Apache-2.0 מצורף לחבילה בבנייה (`vendor/LICENSE-Apache-2.0.txt`, מתוך חבילת MediaPipe).

## כלים לבדיקה בלבד (לא נכללים בתוסף)
`tools/` ו-`tests/` משתמשים גם ב: Playwright (Apache-2.0), transformers.js / transformers (Apache-2.0), DETR ResNet-50 (Apache-2.0), CLIP (MIT), YOLOX ו-RT-DETR (Apache-2.0), Ultralytics YOLO (AGPL-3.0, **בהשוואה בלבד**, לא מופץ), MediaPipe (Apache-2.0).
