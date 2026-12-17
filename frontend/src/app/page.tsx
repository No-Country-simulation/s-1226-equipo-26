import Link from "next/link";
import { ApiStatusBadge } from "@/features/health/components/api-status-badge";
import { Building2, ShieldCheck, Smartphone } from "lucide-react";

const superficies = [
  {
    href: "/admin",
    nombre: "Administración",
    dispositivo: "Desktop",
    descripcion:
      "Gestión de edificios, unidades, residentes, personal y reportes.",
    icono: Building2,
  },
  {
    href: "/porteria",
    nombre: "Portería",
    dispositivo: "Tablet",
    descripcion:
      "Validación de pases QR, registro de visitas y control de accesos en vivo.",
    icono: ShieldCheck,
  },
  {
    href: "/app",
    nombre: "Residente",
    dispositivo: "PWA Mobile",
    descripcion:
      "Autorización de visitas, generación de pases QR y notificaciones.",
    icono: Smartphone,
  },
];

export default function Home() {
  return (
    <main className="flex flex-1 flex-col items-center justify-center gap-8 p-6 md:p-12">
      <div className="flex flex-col items-center gap-3 text-center">
        <div className="flex items-center gap-2">
          <Building2 className="h-8 w-8 text-primary" />
          <h1 className="text-4xl font-bold tracking-tight">EdiFlow</h1>
        </div>
        <p className="max-w-md text-sm text-muted-foreground">
          Plataforma integral de gestión de edificios con tres superficies
          dedicadas.
        </p>
        <ApiStatusBadge />
      </div>

      <div className="grid w-full max-w-4xl grid-cols-1 gap-4 sm:grid-cols-3">
        {superficies.map(({ href, nombre, dispositivo, descripcion, icono: Icon }) => (
          <Link
            key={href}
            href={href}
            className="group flex flex-col justify-between rounded-xl border border-border bg-card p-6 shadow-xs transition-all hover:border-primary/50 hover:shadow-md"
          >
            <div className="flex flex-col gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-primary/10 text-primary group-hover:bg-primary group-hover:text-primary-foreground transition-colors">
                <Icon className="h-5 w-5" />
              </div>
              <div>
                <span className="text-xs font-medium text-muted-foreground uppercase tracking-wider">
                  {dispositivo}
                </span>
                <h2 className="text-lg font-semibold text-foreground group-hover:text-primary transition-colors">
                  {nombre}
                </h2>
              </div>
              <p className="text-xs text-muted-foreground leading-relaxed">
                {descripcion}
              </p>
            </div>
            <div className="mt-4 pt-3 border-t border-border/60 text-xs font-medium text-primary flex items-center gap-1">
              <span>Ingresar</span>
              <span className="transition-transform group-hover:translate-x-1">→</span>
            </div>
          </Link>
        ))}
      </div>
    </main>
  );
}
