import Link from "next/link";

export function Brand() {
  return (
    <Link href="/" className="brand" aria-label="DuePilot home">
      <span className="brand-mark" aria-hidden="true">
        D
      </span>
      DuePilot
    </Link>
  );
}
