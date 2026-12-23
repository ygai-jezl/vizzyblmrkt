import Link from "next/link";

/** One small line with a link to the brand's newsletter (Work task 57): Create, a launch's End step and Settings. */
export function NewsletterNote({ note, framed = false }: { note: { text: string; link: { label: string; href: string } } | null; framed?: boolean }) {
  if (!note) return null;
  return (
    <p className={framed ? "rounded-md border border-neutral-200 p-3 text-xs text-neutral-500 dark:border-neutral-800" : "text-xs text-neutral-500"}>
      {note.text}{" "}
      <Link href={note.link.href} className="font-medium text-blue-700 underline dark:text-blue-300">
        {note.link.label}
      </Link>
    </p>
  );
}
