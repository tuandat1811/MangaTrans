# 🍓 MangaTrans

Extension cho **Google Chrome** và **Microsoft Edge** dịch manga / manhwa / manhua ngay trên
trang bạn đang đọc: nhận dạng chữ trong ảnh, dịch, xoá chữ gốc và **vẽ lại (redraw)** bản dịch
vào đúng bong bóng thoại.

## Cách hoạt động

Toàn bộ đều **miễn phí**, không cần API key:

1. **Tìm bong bóng thoại** trong ảnh: các vùng nền sáng liền khối có chữ bên trong.
2. **Nhận dạng chữ (OCR)** ngay trong trình duyệt bằng Tesseract.js. Chữ Nhật dọc dùng mô hình riêng.
3. **Dịch** bằng engine bạn chọn:
   - **Google Translate** (mặc định): dùng endpoint công khai mà trình dịch của Google dùng. Không chính thức, có thể bị giới hạn khi dịch quá nhiều.
   - **MyMemory:** API dịch miễn phí chính thức, khoảng 5.000 ký tự/ngày (khoảng 50.000 nếu nhập email trong Cài đặt).
   - **LibreTranslate:** mã nguồn mở, tự chạy được: `docker run -p 5000:5000 libretranslate/libretranslate`,
     rồi nhập `http://localhost:5000` trong Cài đặt.
4. **Vẽ lại:** xoá chữ gốc và căn bản dịch vừa bong bóng.

Lần đầu dịch mỗi ngôn ngữ, extension tải dữ liệu OCR (2–5 MB) từ jsDelivr và lưu lại để dùng về sau.
Hãy chọn đúng **ngôn ngữ gốc** của truyện (Nhật / Hàn / Trung / Anh) trong popup, vì OCR cần biết trước ngôn ngữ.

## Cài đặt (chế độ nhà phát triển)

Yêu cầu: Node.js 18 trở lên.

```powershell
npm install
npm run build
```

Sau đó:

- **Chrome:** mở `chrome://extensions`, bật **Developer mode**, bấm **Load unpacked**, chọn thư mục `dist`.
- **Edge:** mở `edge://extensions`, bật **Developer mode**, bấm **Load unpacked**, chọn thư mục `dist`.

Sau khi sửa code, chạy `npm run build` (hoặc `npm run watch`) rồi bấm nút tải lại extension.
Các tab đã mở trước đó cần tải lại trang.

## Cách dùng

- Di chuột lên ảnh truyện, bấm **🍓 Dịch**. Bấm lần nữa để chuyển giữa ảnh gốc và bản dịch.
- Chuột phải lên ảnh, chọn **Dịch ảnh này (MangaTrans)**.
- Popup: **Dịch tất cả ảnh trên trang**, chọn engine, ngôn ngữ gốc và ngôn ngữ đích, bật **Tự động dịch** cho trang đang xem
  (ảnh sẽ được dịch khi bạn cuộn tới).
- Phím tắt: `Alt+Shift+T` dịch cả trang, `Alt+Shift+O` chuyển giữa ảnh gốc và bản dịch.

Ảnh đã dịch được lưu trong bộ nhớ đệm, nên mở lại chương cũ thì không phải OCR và dịch lại.

## Kiến trúc

```
src/
  background/     service worker: tải ảnh, gọi engine, cache, menu chuột phải
    index.js        định tuyến message, OCR rồi dịch, cache key
    image.js        tải ảnh (tự đặt Referer chống hotlink), chụp màn hình dự phòng
    freeTranslate.js Google / MyMemory / LibreTranslate
    cache.js        cache kết quả theo SHA-256 của ảnh
  offscreen/      trang ẩn chạy Tesseract (service worker không tạo được Web Worker)
  free/
    detect.js       tìm bong bóng thoại: vùng trắng liền khối có chữ bên trong
    ocr.js          OCR từng bong bóng (chữ Nhật dọc dùng jpn_vert)
  content/        chạy trên trang truyện
    index.js        nút hover, tự động dịch, thay ảnh gốc bằng bản dịch
    render.js       redraw: xoá chữ gốc, tự căn cỡ chữ vào bong bóng
    ui.js           nút, nhãn trạng thái, thông báo (shadow DOM)
  popup/, options/  giao diện
static/           manifest.json, HTML/CSS, icon
test/             trang demo cho redraw và OCR (không cần extension)
```

Cách lấy ảnh, theo thứ tự: service worker tải ảnh bằng Referer của trang đọc truyện; nếu không
được thì content script đọc pixel từ ảnh; nếu vẫn không được thì chụp phần ảnh đang hiển thị trên màn hình.

## Demo không cần extension

```powershell
npm run build
npm run demo
```

Phục vụ thư mục `test/` cùng với `dist/tesseract/` (đặt thành `test/tesseract/`) qua một server tĩnh bất kỳ,
rồi mở `render-demo.html` (redraw) hoặc `ocr-demo.html` (phát hiện bong bóng + OCR).

## Giới hạn hiện tại

- Chỉ tìm chữ trong bong bóng nền sáng. Chữ trên nền tranh, bong bóng tối và hiệu ứng âm thanh (SFX) thì bỏ qua.
- Dịch máy từng câu nên không hiểu ngữ cảnh cả trang; tên nhân vật có thể bị dịch không thống nhất.
- Chữ viết tay hoặc font cách điệu thì OCR hay đọc sai.
- Các trình đọc vẽ trang bằng `<canvas>` (thay vì `<img>`) chưa được hỗ trợ.
- Trang có CSP chặn cả ảnh `blob:` lẫn `data:` thì không hiện được ảnh dịch.
