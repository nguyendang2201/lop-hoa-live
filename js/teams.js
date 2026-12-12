// Đội chơi: màu lấy từ logo ADVO (+2 màu phụ khi chia 5–6 đội)
export const TEAMS = [
  { name: "Đội Cam", color: "#F59A1F" },
  { name: "Đội Xanh", color: "#2B3691" },
  { name: "Đội Đỏ", color: "#C92A2A" },
  { name: "Đội Lá", color: "#2BB24C" },
  { name: "Đội Tím", color: "#7B4BB7" },
  { name: "Đội Vàng", color: "#C99700" },
];
export const MAX_OPEN_LEN = 200;
// khóa câu trả lời theo lần hỏi: lần 1 = id câu, lần 2 = id~2, ...
export const attemptKey = (qid, n) => (n > 1 ? `${qid}~${n}` : qid);

// Thả cảm xúc (ẩn danh) và độ tự tin khi chọn đáp án
export const REACTIONS = [
  { icon: "💡", label: "Hiểu rồi" },
  { icon: "❓", label: "Chưa hiểu" },
  { icon: "🤯", label: "Khó quá" },
  { icon: "👏", label: "Hay quá" },
];
export const CONFIDENCE = [
  { icon: "🎯", label: "Chắc chắn" },
  { icon: "🤔", label: "Phân vân" },
  { icon: "🎲", label: "Đoán" },
];
