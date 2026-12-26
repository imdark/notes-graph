/**
 * The licences are kept as their owners wrote them, with lines broken for a
 * wide screen. Shown, a line that long runs on into the next, except where the
 * next one is a point of a lettered list.
 */
export const flowLicence = (text: string) =>
  text.replace(/(.{69,})\n(?=\S)(?!\([a-z]\) )/g, '$1 ');
