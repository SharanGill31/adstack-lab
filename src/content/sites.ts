import type { Publication } from "./types";

export const publications: Publication[] = [
  {
    id: "daily-ledger",
    name: "The Daily Ledger",
    tagline: "News from Harbourford and the Northmere region",
    sections: [
      { id: "news", name: "News" },
      { id: "elections", name: "Elections" },
      { id: "business", name: "Business" },
    ],
    theme: {
      masthead: "bg-[#14213d] text-white",
      accentText: "text-[#b5362b]",
      accentBorder: "border-[#b5362b]",
    },
  },
  {
    id: "pitchside",
    name: "Pitchside",
    tagline: "Football, cricket and tennis, from the touchline",
    sections: [
      { id: "football", name: "Football" },
      { id: "cricket", name: "Cricket" },
      { id: "tennis", name: "Tennis" },
    ],
    theme: {
      masthead: "bg-[#0f5132] text-white",
      accentText: "text-[#0f7a4a]",
      accentBorder: "border-[#0f7a4a]",
    },
  },
];
