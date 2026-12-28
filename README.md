# Pocket Scanner

A document scanner and file converter that runs in the browser. It works on phones and computers, installs to the home screen, and processes your documents on your own device.

**[Open the app](https://wafa-lgtm.github.io/pocket-scanner/)**

| Choose what to scan | Review the result | Save it |
|---|---|---|
| <img src="docs/screenshots/home.png" width="240" alt="Home screen with scan types"> | <img src="docs/screenshots/review.png" width="240" alt="A page straightened and cleaned, ready for review"> | <img src="docs/screenshots/export.png" width="240" alt="Export choices: PDF, Word and pictures"> |

## The problem

Sending a clean copy of a document from a phone usually means installing an app, creating an account, or uploading private papers such as an ID card to a website. Pocket Scanner does the job in a web page, without an account and without uploading scans to a processing server.

## Who it is for

Anyone who needs to scan, convert or move a document quickly, such as students handing in handwritten work or people preparing application files.

## Features

- **Six scan types:** A4 document, any paper, ID card, passport, receipt and photo. ID cards (85.6 × 54 mm) and passports (125 × 88 mm) are placed on A4 at real size.
- **ID photos (صورة شمسية):** the camera guides the face into place, then the app frames it at 35 × 45 mm on a white background and makes a sheet of 8 to print, or one file to upload.
- **Automatic page detection**, with corners you can drag to correct it.
- **Built-in camera** with a guide frame for each type, many shots in a row, and a flashlight where the phone supports it. If it cannot start, the phone's own camera is used.
- **Clean-up filters:** Enhance, Document (removes shadows), Grayscale and B&W, plus photo looks.
- **Export** to PDF, Word or JPG, with page reordering.
- **PDF to editable Word**, and **Word to PDF**.
- **Device linking by QR code**, to send files between a phone and a computer.
- **Installable**, and scans in progress survive closing the app.

## Technologies

HTML, CSS and JavaScript modules, with no framework and no build step. Browser APIs: Canvas, MediaDevices (camera), IndexedDB, Service Worker and WebRTC (through PeerJS). The bundled libraries are [listed below](#third-party-code).

## How it works

```mermaid
flowchart LR
  A[Camera or picture] --> B[Find page corners]
  B --> C[Straighten]
  C --> D[Filter]
  D --> E[(IndexedDB)]
  E --> F[PDF, Word or JPG]
  F --> G[Share, download or send to a linked device]
```

| File | Role |
|---|---|
| `js/imaging.js` | Page detection, perspective correction and filters |
| `js/camera.js` | Live camera and flashlight |
| `js/idphoto.js`, `js/face.js` | ID photos: face guidance, framing, white background and the print sheet |
| `js/pdf.js`, `js/docx.js`, `js/zip.js` | Write PDF, Word and ZIP files directly, without a library |
| `js/convert.js`, `js/word2pdf.js` | PDF to Word, and Word to PDF |
| `js/link.js` | Device linking and file transfer |
| `js/store.js` | Saves pages in IndexedDB |
| `js/app.js` | Interface and app state |

**Finding the page.** The picture is reduced to 320 px and blurred, then an Otsu threshold separates bright paper from the background. The largest bright region becomes the page, and its four extreme points become the corners. If the shape is not close to a rectangle, the app does not guess and leaves the corners to you.

**Straightening.** A homography maps the four corners to a rectangle, with bilinear sampling. Known formats are forced to their exact proportions.

**Removing shadows.** The app estimates the brightness of the bare paper block by block, then divides the picture by it, so uneven light disappears and the ink stays dark.

## Run it locally

```bash
git clone https://github.com/wafa-lgtm/pocket-scanner.git
cd pocket-scanner
python3 -m http.server 8000
```

Open http://localhost:8000. To use the camera on a phone, open the hosted version: browsers only allow the camera over HTTPS.

To install it: Safari > Share > **Add to Home Screen** on iPhone, or the browser menu > **Install app** on Android and computers.

## Testing

There are no automated tests yet. These were checked by script in Chromium, with an artificial photo of a page and a sample PDF:

- the detected corners were within about 1% of the real ones
- PDF, Word and JPG exports produced valid files
- a text PDF became a Word file with its text intact, and converted back to PDF

The camera and device linking were not part of that check.

## Known limitations

- Page detection needs the paper to be brighter than the background. White paper on a white table needs manual corners.
- There is no text recognition (OCR). Scanned pages stay pictures in Word files.
- Word to PDF stores each page as a picture, so its text cannot be selected. Old `.doc` files must be saved as `.docx` first.
- ID photos follow the 35 × 45 mm white-background format, but the office receiving them decides whether to accept one. Fine or loose hair can lose some detail when the background is replaced.
- HEIC photos only open on Apple devices.
- Device linking needs the app open on both devices and uses the public PeerJS service to connect them. If a direct connection is impossible, the encrypted transfer may pass through a relay.

## Development

Wafaa Berbache found the problem, worked out the solution and tested the result. The app was built with AI assistance.

## Third-party code

In `vendor/` and `fonts/`:

- [PDF.js](https://github.com/mozilla/pdf.js) 4.10 (Apache-2.0): reads PDFs
- [docx-preview](https://github.com/VolodymyrBaydalka/docxjs) 0.4 (Apache-2.0) and [JSZip](https://github.com/Stuk/jszip) 3.10 (MIT): lay out Word files
- [MediaPipe Tasks Vision](https://github.com/google-ai-edge/mediapipe) 0.10.21 (Apache-2.0): finds the face and separates the person from the background, on the device
- [html2canvas](https://github.com/niklasvh/html2canvas) 1.4 (MIT): turns those pages into pictures
- [PeerJS](https://github.com/peers/peerjs) 1.5 (MIT): device-to-device transfer
- [jsQR](https://github.com/cozmo/jsQR) 1.4 (Apache-2.0) and [qrcode-generator](https://github.com/kazuhikoarase/qrcode-generator) 2.0 (MIT): read and draw QR codes
- [Plus Jakarta Sans](https://github.com/tokotype/PlusJakartaSans) (SIL Open Font License, see `fonts/OFL.txt`)
