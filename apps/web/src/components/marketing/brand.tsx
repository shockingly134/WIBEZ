import Image from "next/image";
import Link from "next/link";

export function Brand({ priority = false }: { priority?: boolean }) {
  return (
    <Link href="/" className="wz-brand">
      <Image src="/brand/logo-dark.png" alt="" width={36} height={36} priority={priority} />
      <span>WIBEZ</span>
    </Link>
  );
}
