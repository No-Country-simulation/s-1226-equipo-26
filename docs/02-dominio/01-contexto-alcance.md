---
estado: borrador
version: 0.1
fecha: 2026-12-12
---

# Contexto y alcance del dominio

## 1. Contexto de negocio

Una empresa administra uno o más edificios y condominios. Alrededor de cada edificio operan cuatro grupos: la administración, la recepción (portería), los residentes (propietarios e inquilinos) y los visitantes, proveedores y personal de turno.

EdiFlow es el sistema que une a esos grupos sobre un mismo registro. Todo lo que ocurre en el edificio entra por una de estas cuatro puertas y queda vinculado a un edificio y a una unidad.

```
        Administración            Portería                Residente
        (escritorio)             (tablet)                 (móvil, PWA)
              │                     │                         │
              └──────────────┬──────┴────────────┬────────────┘
                             ▼                   ▼
                        ┌─────────────────────────────────┐
                        │            EdiFlow              │
                        │  core · accesos · deliveries    │
                        │  espacios · tickets · auditoría │
                        └─────────────────────────────────┘
                             │                   │
                    Supabase Auth/Storage   PostgreSQL
```

**Fuera del sistema:** WhatsApp, pagos de gastos comunes, hardware de acceso, app nativa. Los visitantes no son usuarios: no tienen cuenta ni sesión, interactúan a través del residente que los autoriza.

## 2. Alcance por sprint

| Sprint | Contextos incluidos | Gate |
| --- | --- | --- |
| S1 | `core` (organización, edificios, unidades, personas, membresías, personal y turnos), `access` (visitas, pases, accesos), `audit` (eventos) | G1 |
| S2 | `deliveries`, `spaces` (espacios y reservas), `tickets` | G2 |
| S3 | Lectura agregada de todo lo anterior: Ficha 360, timeline, búsqueda, export | G3 |
| S4 | Nada nuevo: hardening, E2E, deploy, demo | G4 |

Los opcionales (mudanzas, notificaciones, KPIs, offline) no tienen contexto asignado hasta que el equipo decida activarlos.

## 3. Glosario mínimo del dominio

| Término | Significado preciso en EdiFlow |
| --- | --- |
| Organización | El cliente de la plataforma. Raíz del aislamiento. Agrupa edificios |Organización única administrada por EdiFlow. Agrupa los edificios gestionados por el sistema.
| Edificio | Unidad de negocio visible para administración. Puede tener varias torres |
| Torre | Subdivisión física de un edificio; agrupa unidades |
| Unidad | Departamento o local, identificado por torre + código |
| Persona | Persona física registrada, con o sin usuario de sistema |
| Membresía | Vínculo con vigencia entre una persona y una unidad, con rol propietario o inquilino |
| Personal | Integrante de portería, con turnos y usuario de sistema |
| Visita | Autorización que un residente otorga a un visitante sobre su unidad |
| Pase | Representación firmada y de un solo uso de una visita, en formato QR o código |
| Acceso | Hecho registrado de ingreso o egreso, con hora y validador |
| Evento | Registro inmutable de un hecho de dominio. Fuente del timeline |
| Espacio | Área común reservable (salón, parrilla, coworking, cancha) |
| Reserva | Uso de un espacio en una franja, sin solapamiento con otra |
| Ticket | Solicitud unificada: incidente, mantenimiento o pedido del residente |
