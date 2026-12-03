# רכיבים של צד שלישי

התוסף עצמו מופץ ברישיון MIT (ראו `LICENSE`). חבילת התוסף כוללת גם את הרכיבים הבאים, כל אחד ברישיון שלו:

| רכיב | שימוש | רישיון | מקור |
|---|---|---|---|
| MediaPipe Tasks Vision (`vendor/mediapipe/`) | הרצת המודלים בדפדפן | Apache-2.0 | https://www.npmjs.com/package/@mediapipe/tasks-vision |
| EfficientDet-Lite0 (`models/object_detector.tflite`) | זיהוי דמויות אדם | Apache-2.0 | https://huggingface.co/litert-community/MediaPipe-ObjectDetector-EfficientDet-Lite0 |
| BlazeFace short range (`models/face_detector.tflite`) | זיהוי פנים | Apache-2.0 | https://huggingface.co/litert-community/MediaPipe-FaceDetector-BlazeFace-Short-Range |

| TinyCLIP 8M INT8 (`models/tinyclip8m_int8.onnx`) | זיהוי דמויות בציורים | MIT | https://huggingface.co/wkcn/TinyCLIP-ViT-8M-16-Text-3M-YFCC15M |
| ONNX Runtime Web (`vendor/ort/`) | הרצת TinyCLIP מקומית | MIT | https://www.npmjs.com/package/onnxruntime-web |

נוסח רישיון Apache-2.0 מצורף לחבילה בבנייה (`vendor/LICENSE-Apache-2.0.txt`, מתוך חבילת MediaPipe).

## שירותים חיצוניים
| שירות | שימוש | מה נשלח |
|---|---|---|
| Cloudflare 1.1.1.1 for Families (`family.cloudflare-dns.com`) | סיווג אתרים (D31) | **שם האתר בלבד**, בכניסה הראשונה (ואחרי שהמטמון פג) |

## כלים לבדיקה בלבד (לא נכללים בתוסף)
`tools/` ו-`tests/` משתמשים גם ב: Playwright (Apache-2.0), transformers.js / transformers (Apache-2.0), DETR ResNet-50 (Apache-2.0), CLIP (MIT), YOLOX ו-RT-DETR (Apache-2.0), Ultralytics YOLO (AGPL-3.0, **בהשוואה בלבד**, לא מופץ), MediaPipe (Apache-2.0).
