export function rewriteReferences(
  text: string,
  destination: (id: number, image: boolean) => string | null,
): string | null;

export function encodedName(name: string): string;
