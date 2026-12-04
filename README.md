# https://trinhcongthanh88.github.io

Thư viện ảnh tĩnh (HTML + CSS + JS), menu tự sinh theo thư mục.

## Thêm album
1. Tạo thư mục con trong `gallery/`, ví dụ `gallery/7-Du-lịch-Đà-Lạt/`
   (số ở đầu chỉ để sắp thứ tự menu, không hiện ra;
   dấu `-` hoặc `_` hiện thành khoảng trắng).
2. Bỏ ảnh vào (`jpg, jpeg, png, gif, webp, bmp, avif, svg`).
3. Commit + push. Menu tự có thêm mục mới.

## Gallery con
Tạo thư mục bên trong một mục, ví dụ:
```
gallery/1-Tình-yêu/
  anh-chung.jpg          <- ảnh của mục Tình yêu
  1-Đà-Lạt-2024/         <- gallery con: hiện trong menu xổ xuống và thành thẻ album
    anh1.jpg
  2-Nha-Trang/
    Ngày-1/              <- lồng thêm cấp nữa cũng được
```

## Chạy trên máy
Mở bằng VS Code Live Server, hoặc chạy `python -m http.server` rồi vào http://localhost:8000.
(Mở file trực tiếp `file://` sẽ không đọc được thư mục.)

Trang slideshow cũ: `slideshow.html`.

## Trình chiếu
Mỗi gallery có nút **▶ Trình chiếu** (chiếu cả ảnh trong gallery con), chạy toàn màn hình, tự chuyển ảnh.
Phím tắt: `Space` dừng/chạy, `←` `→` chuyển ảnh, `F` toàn màn hình, `Esc` thoát. Trên điện thoại vuốt trái/phải.
