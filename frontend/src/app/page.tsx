import Link from "next/link";
import { ApiStatusBadge } from "@/features/health/components/api-status-badge";
import { UserSessionBar } from "@/features/auth/components/user-session-bar";
import { Building2, ShieldCheck, Smartphone, Lock, LogIn } from "lucide-react";

const superficies = [
  {
    href: "/admin",
    nombre: "Administración",
    dispositivo: "Desktop",
    rolRequerido: "Admin",
    descripcion:
      "Gestión de edificios, unidades, residentes, personal y reportes.",
    icono: Building2,
  },
  {
    href: "/porteria",
    nombre: "Portería",
    dispositivo: "Tablet",
    rolRequerido: "Portería",
    descripcion:
      "Validación de pases QR, registro de visitas y control de accesos en vivo.",
    icono: ShieldCheck,
  },
  {
    href: "/resident/home",
    nombre: "Residente",
    dispositivo: "PWA Mobile",
    rolRequerido: "Residente",
    descripcion:
      "Autorización de visitas, generación de pases QR y notificaciones.",
    icono: Smartphone,
  },
];

export default function Home() {
  return (
    <main className="flex flex-1 flex-col items-center justify-between gap-8 p-6 md:p-12">
      <div className="w-full max-w-4xl flex justify-end">
        <UserSessionBar />
      </div>

      <div className="flex flex-col items-center gap-3 text-center my-auto">
        <div className="flex items-center gap-2">
          <Building2 className="h-8 w-8 text-primary" />
          <h1 className="text-4xl font-bold tracking-tight">EdiFlow</h1>
        </div>
        <p className="max-w-md text-sm text-muted-foreground">
          Plataforma integral de gestión de edificios con tres superficies
          dedicadas y seguridad multi-tenant.
        </p>
        <div className="flex flex-wrap items-center justify-center gap-3 mt-1">
          <ApiStatusBadge />
          <Link
            href="/login"
            className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-medium bg-zinc-900 text-white hover:bg-zinc-800 transition-colors shadow-xs"
          >
            <LogIn className="w-3.5 h-3.5" />
            <span>Acceso y Login</span>
          </Link>
        </div>
      </div>

      <div className="grid w-full max-w-4xl grid-cols-1 gap-4 sm:grid-cols-3">
        {superficies.map(({ href, nombre, dispositivo, rolRequerido, descripcion, icono: Icon }) => (
          <Link
            key={href}
            href={href}
            className="group flex flex-col justify-between rounded-xl border border-border bg-card p-6 shadow-xs transition-all hover:border-primary/50 hover:shadow-md"
          >
            <div className="flex flex-col gap-3">
              <div className="flex items-center justify-between">
                <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-primary/10 text-primary group-hover:bg-primary group-hover:text-primary-foreground transition-colors">
                  <Icon className="h-5 w-5" />
                </div>
                <span className="inline-flex items-center gap-1 text-[11px] font-mono px-2 py-0.5 rounded bg-zinc-100 text-zinc-600 border border-zinc-200">
                  <Lock className="w-3 h-3 text-zinc-400" />
                  {rolRequerido}
                </span>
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
            <div className="mt-4 pt-3 border-t border-border/60 text-xs font-medium text-primary flex items-center justify-between">
              <span>Ingresar protegido</span>
              <span className="transition-transform group-hover:translate-x-1">→</span>
            </div>
          </Link>
        ))}
      </div>
    </main>
  );
}
