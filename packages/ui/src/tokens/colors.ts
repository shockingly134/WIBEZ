export const colors = {
  brand: {
    primary: "#FF4D6D",
    primaryDark: "#C9184A",
    secondary: "#FFB703",
  },
  neutral: {
    0: "#FFFFFF",
    50: "#F8F9FA",
    100: "#F1F3F5",
    200: "#E9ECEF",
    300: "#DEE2E6",
    400: "#CED4DA",
    500: "#ADB5BD",
    600: "#6C757D",
    700: "#495057",
    800: "#343A40",
    900: "#212529",
    1000: "#000000",
  },
  semantic: {
    success: "#2DC653",
    warning: "#FFB703",
    error: "#E63946",
    info: "#4CC9F0",
  },
} as const;

export type Colors = typeof colors;
