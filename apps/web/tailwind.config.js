/** @type {import('tailwindcss').Config} */
module.exports = {
  darkMode: "class",
  content: ["./src/**/*.{js,ts,jsx,tsx}"],
  theme: {
    extend: {
      colors: {
        brand: {
          DEFAULT: "#EA580C",
          hover: "#C2410C",
        },
        canvas: "#F8FAFC",
      },
      fontFamily: {
        sans: [
          "var(--font-inter)",
          "var(--font-devanagari)",
          "var(--font-telugu)",
          "sans-serif",
        ],
      },
    },
  },
  plugins: [],
};
