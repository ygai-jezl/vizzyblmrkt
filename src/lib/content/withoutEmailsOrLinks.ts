/**
 * A link written without https: a www. address, or a host whose last part is letters followed by a
 * path ("drive.google.com/file/d/abc"). A word with dots and no path ("e.g.", "1.5") is not one.
 */
const BARE_LINK = /(?:^|(?<=\s|[("'\[]))(?:www\.\S+|(?:[a-z0-9-]+\.)+[a-z]{2,}\/\S*)/gi;

/**
 * Text with every email address and link taken out (with or without https), the rest as it was:
 * for names and notes people write about files, which YouGrow keeps and shows but which must not
 * carry anyone's address or a way into a file. The data room's names and notes and a Drive file's
 * name in Knowledge use it, each then making it one line and cutting it to its own length.
 */
export function withoutEmailsOrLinks(raw: string): string {
  return raw.replace(/\S+@\S+\.\S+/g, "").replace(/https?:\/\/\S+/gi, "").replace(BARE_LINK, "");
}
