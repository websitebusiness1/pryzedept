export const REGIONS = [
  ['metro_manila', 'Metro Manila'],
  ['luzon', 'Luzon (outside Metro Manila)'],
  ['visayas', 'Visayas'],
  ['mindanao', 'Mindanao'],
] as const;

export const regionLabel = (key: string) => REGIONS.find(([k]) => k === key)?.[1] ?? key;
