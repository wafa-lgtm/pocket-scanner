# Pocket Scanner

A document scanner that runs in the browser. It works on iPhone, Android (Samsung) and PC, and installs to the home screen like an app.

- **Scan:** take a photo or pick pictures. The page edges are found automatically, and you can drag the corners to adjust.
- **Clean up:** rotate, and choose a look: Original, Enhance, Document (removes shadows), Grayscale or B&W.
- **Multi-page:** add pages, reorder them and delete them.
- **Save as:** PDF, Word (.docx) or JPG pictures. Use Share to send to Photos, Files, AirDrop, WhatsApp or Drive, or Download.
- **Private:** everything is processed and stored on your device; nothing is uploaded.

No build step and no dependencies: plain HTML, CSS and JavaScript modules.

## Run locally

```bash
python3 -m http.server 8000
```

Then open http://localhost:8000. Phones need an HTTPS address to use the camera, so test on a phone through the hosted version.
