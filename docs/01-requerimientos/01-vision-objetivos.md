---
estado: borrador
version: 0.1
fecha: 2026-12-12
fuente: Ediflow.md (contexto del proyecto), Ediflow Backlog V3.md
---

# Visión y objetivos

## 1. Problema

La administración de edificios y condominios se sostiene sobre canales dispersos: portería, WhatsApp, planillas, proveedores y sistemas de acceso independientes. La información existe, pero no está vinculada. Ante una consulta o un incidente, nadie puede responder con una sola mirada:

> ¿Qué ocurrió, en qué unidad, quién está involucrado, qué autorización existe, quién gestionó la solicitud y qué acciones se realizaron?

El costo no es el volumen de información, es la falta de una gestión centralizada y trazable.

## 2. Objetivo

Construir una fuente única de información para la operación del edificio, donde administración, portería y residentes consulten y gestionen lo que les corresponde, y donde cada acción quede registrada con autor, fecha y entidad.

La cadena que el sistema debe sostener sin cortes:

`Edificio → Unidad → Residente → Accesos → Deliveries → Reservas → Mudanzas → Incidentes → Mantenimiento → Notificaciones`

## 3. Criterio de éxito

Un usuario selecciona un edificio o una unidad y, sin salir de esa pantalla ni buscar en otros sistemas, consulta residentes, accesos, deliveries, reservas, tickets y el historial de acciones, cada hecho con autor y fecha.

Operacionalizado para el Gate G3 (ED-314): **cinco consultas reales respondidas solo desde la Ficha 360**.

## 4. Objetivos medibles por gate

| Gate | Objetivo verificable |
| --- | --- |
| G1 | Alcance v1 y ERD firmados; entorno levantado; flujo residente → pase QR → check-in/out verificado de punta a punta con eventos registrados |
| G2 | Deliveries, espacios/reservas y tickets operando y emitiendo eventos hacia la unidad |
| G3 | Ficha 360 aprobada con datos reales; opcionales verificados o descartados formalmente |
| G4 | Release congelado, E2E en verde, demo de 5 minutos aprobada |

## 5. Lo que el proyecto no es

No es reemplazar WhatsApp o una planilla por una pantalla. Es reemplazar la reconstrucción manual de la historia de cada unidad por un registro único y consultable.
