export const PAPERS = {
  a4: [210, 297],
  a3: [297, 420],
  a5: [148, 210],
  letter: [215.9, 279.4],
  legal: [215.9, 355.6],
} satisfies Record<string, [number, number]>;

export type Paper = keyof typeof PAPERS;
