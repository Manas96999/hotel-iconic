const MENU_NAME_CHOICES: Record<string, string[]> = {
  "naan / paratha / kulcha": ["Naan", "Paratha", "Kulcha"],
  "butter naan / paratha / kulcha": ["Butter Naan", "Butter Paratha", "Butter Kulcha"],
  "paneer chilly / manchurian": ["Paneer Chilly", "Paneer Manchurian"],
  "veg manchurian / chilly": ["Veg Manchurian", "Veg Chilly"],
  "gobi manchurian / chilly": ["Gobi Manchurian", "Gobi Chilly"],
  "mushroom manchurian / chilly": ["Mushroom Manchurian", "Mushroom Chilly"],
  "pomfret fry / tawa": ["Pomfret Fry", "Pomfret Tawa"],
  "surmai fry / tawa (2 slice)": ["Surmai Fry (2 Slice)", "Surmai Tawa (2 Slice)"],
  "prawns tawa / fry": ["Prawns Tawa", "Prawns Fry"],
  "ice cream scoop (single / double)": ["Ice Cream Scoop (Single)", "Ice Cream Scoop (Double)"],
  "cold drinks (can / bottle)": ["Cold Drinks (Can)", "Cold Drinks (Bottle)"],
};

function normalizeMenuName(name: unknown): string {
  return String(name || "")
    .trim()
    .toLowerCase()
    .replace(/\bparathe\b/g, "paratha")
    .replace(/\s*\/\s*/g, " / ")
    .replace(/\s+/g, " ");
}

export function getMenuNameChoices(name: unknown): string[] {
  return MENU_NAME_CHOICES[normalizeMenuName(name)] || [];
}

export function isValidMenuNameChoice(menuName: unknown, selectedName: unknown): boolean {
  const selected = String(selectedName || "").trim();
  return getMenuNameChoices(menuName).some((choice) => choice.toLowerCase() === selected.toLowerCase());
}

export function getMenuCartKey(item: { _id: unknown; title: unknown }): string {
  return `cart:${encodeURIComponent(String(item._id))}:${encodeURIComponent(String(item.title))}`;
}
