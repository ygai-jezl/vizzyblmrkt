/** A page's words in its language: a catalogue key, with values for its {placeholders}. */
export type PageWords = (key: string, vars?: Record<string, string | number>) => string;
