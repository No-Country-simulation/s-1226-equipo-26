import Link from "next/link";

const superficies = [
  { href: "/admin", nombre: "Administración" },
  { href: "/porteria", nombre: "Portería" },
  { href: "/app", nombre: "Residente" },
];

export default function Home() {
  return (
    <main className="flex flex-1 flex-col items-center justify-center gap-6 p-8">
      <h1 className="text-3xl font-semibold">EdiFlow</h1>
      <nav className="flex gap-4">
        {superficies.map(({ href, nombre }) => (
          <Link key={href} href={href} className="underline underline-offset-4">
            {nombre}
          </Link>
        ))}
      </nav>
    </main>
  );
}
