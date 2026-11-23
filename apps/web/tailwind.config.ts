import type { Config } from "tailwindcss";

const config: Config = {
  content: [
    "./src/app/**/*.{ts,tsx}",
    "./src/components/**/*.{ts,tsx}",
  ],
  theme: {
    extend: {
      colors: {
        neutral: {
          50: "#FCF8FF", 100: "#FCF8FF", 200: "#E6DDEF", 300: "#D0C4DF",
          400: "#BBB0C8", 500: "#B0A1C2", 600: "#A596B8", 700: "#665575",
          800: "#3A2F4B", 900: "#181321", 950: "#0D0A14",
        },
        brand: {
          primary: "#CE3453",
          "primary-dark": "#B9254B",
          secondary: "#FFE28A",
        },
        wz: {
          ink: "#0D0A14",
          surface: "#181321",
          raised: "#251D32",
          border: "#3A2F4B",
          text: "#FCF8FF",
          muted: "#BBB0C8",
          violet: "#C2A2FF",
          "violet-deep": "#6730CA",
          coral: "#FF8AA0",
          "coral-deep": "#CE3453",
          cyan: "#11C8F0",
          blue: "#2476F5",
          sun: "#FFE28A",
        },
      },
      fontFamily: {
        sans: ["var(--font-inter)", "system-ui", "sans-serif"],
        "wz-display": ["var(--font-display)", "system-ui", "sans-serif"],
        "wz-serif": ["var(--font-serif)", "Georgia", "serif"],
        "wz-mono": ["var(--font-mono)", "ui-monospace", "monospace"],
      },
    },
  },
  plugins: [],
};

export default config;
