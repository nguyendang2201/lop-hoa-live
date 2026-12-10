// ===================================================================
//  CẤU HÌNH — chỉ cần sửa file này (xem HUONG-DAN-CAI-DAT)
// ===================================================================

// 1) Dán cấu hình Firebase của bạn vào đây
//    (Firebase Console → Project settings → Your apps → SDK setup and configuration → Config)
export const firebaseConfig = {
  apiKey: "AIzaSyDiEnbCS_9AJZ-q12hJPV890WSHlHqyW18",
  authDomain: "hoa-hoc-ec0b9.firebaseapp.com",
  databaseURL: "https://hoa-hoc-ec0b9-default-rtdb.asia-southeast1.firebasedatabase.app",
  projectId: "hoa-hoc-ec0b9n",
  appId: "1:797022927731:web:3e5c41473f9890bc7f2306",
};

// 2) Tên hiển thị (header trang học sinh, trang giáo viên và report)
export const BRAND_TITLE = "Lớp Hóa trực tuyến";
export const BRAND_SUB = "cùng Anh Nguyên Đặng";
export const LOGO = "img/advo-logo.png";   // logo ADVO (đặt "" để ẩn)
export const BRAND = `${BRAND_TITLE} ${BRAND_SUB}`;

// 3) Link trang học sinh (trang LadiPage có gắn đoạn loader). Hiện ở trang giáo viên để bạn copy gửi học sinh.
export const STUDENT_URL = "https://online.advo.edu.vn/lophoa";

// 4) Thời gian mặc định cho mỗi câu (giây) nếu trong file không ghi
export const DEFAULT_TIME = 30;
