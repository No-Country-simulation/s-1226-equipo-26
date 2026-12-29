---
estado: borrador
version: 0.1
fecha: 2026-12-12
---

# Interesados

| Interesado | Qué necesita | Qué le duele hoy | Peso en el alcance |
| --- | --- | --- | --- |
| Administración del edificio | Ver el estado completo de cada unidad y responder consultas con evidencia | Información en cinco lugares; sin historial de quién hizo qué | Alto: superficies `/admin` y Ficha 360 |
| Portería / recepción | Validar un acceso en segundos y dejar registro sin escribir de más | Registros manuales incompletos, demoras, autorizaciones que no puede verificar | Alto: `/porteria`, tablet, check-in en ≤ 3 taps |
| Residente (propietario o inquilino) | Autorizar visitas, saber si tiene paquetes, reservar, reportar | Depende de llamar o escribir por WhatsApp; no sabe el estado de su solicitud | Alto: `/resident` PWA |
| Personal de turno y proveedores | Ser identificados al ingresar | Turnos y accesos no constan en ningún sistema | Medio: `staff`, `shifts` |
| Equipo del proyecto (Design, FE, BE, QA) | Un alcance congelado y trazable para no inventar | Cada uno interpreta el backlog a su manera | Alto: estos documentos |
| Docente / evaluador de la simulación | Evidencia de gates y artefactos firmados | — | Medio: estados y versiones de cada documento |

## Alcance de responsabilidad

| Rol del sistema | Quién lo opera | Qué puede hacer |
| --- | --- | --- |
| `admin` | Administración del edificio | Todo lo de su edificio: ABM de core, reglas de espacios, asignación de tickets, lectura de auditoría |
| `porteria` | Personal de recepción en turno | Validar pases, registrar ingreso/egreso, recibir deliveries, consultar el panel del día |
| `residente` | Propietario o inquilino con membresía vigente | Gestionar sus visitas y pases, ver sus deliveries, reservar, crear y seguir sus tickets |

Un usuario puede tener más de un rol en edificios distintos (ej.: administra un edificio y vive en otro). El rol efectivo se resuelve por edificio, no por cuenta.
