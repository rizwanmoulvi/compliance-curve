/** ISO-3166 numeric codes used by the demo. Synthetic test identities only. */
export const COUNTRIES: Record<number, string> = {
  36: "Australia",
  76: "Brazil",
  124: "Canada",
  158: "Taiwan",
  192: "Cuba",
  250: "France",
  276: "Germany",
  344: "Hong Kong",
  356: "India",
  360: "Indonesia",
  364: "Iran",
  392: "Japan",
  408: "North Korea",
  410: "South Korea",
  458: "Malaysia",
  608: "Philippines",
  643: "Russia",
  702: "Singapore",
  704: "Vietnam",
  760: "Syria",
  764: "Thailand",
  784: "United Arab Emirates",
  826: "United Kingdom",
  840: "United States",
};

export const countryName = (code: number | bigint | undefined) => {
  if (code === undefined) return "—";
  const n = Number(code);
  if (n === 0) return "Not set";
  return COUNTRIES[n] ? `${COUNTRIES[n]} (${n})` : `Code ${n}`;
};

export const COUNTRY_OPTIONS = Object.entries(COUNTRIES)
  .map(([code, name]) => ({ code: Number(code), name }))
  .sort((a, b) => a.name.localeCompare(b.name));
