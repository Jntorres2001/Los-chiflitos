# Cafetería Los Chiflitos

Sistema del negocio: ventas, fiados, caja, compras, inventario, recetas, pedidos, ganancias, historial y reportes en PDF y Excel. Se usa desde el celular, la tablet o la computadora, y se instala como una app.

Empieza vacío: sin ventas, precios ni costos inventados.

## Ponerlo en internet

Hay dos caminos. Los dos dan una dirección `https://…` que abres en cualquier celular.

### Camino 1: Railway (el más fácil)

No hay que manejar un servidor. En diciembre de 2026 el plan Hobby cuesta desde 5 dólares al mes. Revisa el precio en <https://railway.com/pricing>.

1. Entra a <https://railway.com> con tu cuenta de GitHub y crea un proyecto nuevo.
2. Toca **+ New → Database → Postgres**.
3. Toca **+ New → GitHub Repo** y elige `Los-chiflitos`. Railway encuentra solo el archivo `Dockerfile`.
4. Abre ese servicio (no el de Postgres), entra a **Variables** y agrega:

   | Nombre | Valor |
   |---|---|
   | `DATABASE_URL` | `${{Postgres.DATABASE_URL}}` |
   | `SETUP_CODE` | Un código secreto que tú inventes, de 6 letras o más |

5. En **Settings → Networking** toca **Generate Domain**. Esa es la dirección de tu sistema.
6. En el servicio de Postgres, pestaña **Backups**, activa las copias automáticas. Si tu plan no las ofrece, descarga tú la copia cada semana (mira “Copias de seguridad”).

### Camino 2: un servidor propio

Necesitas un servidor con Ubuntu (2 GB de memoria) y un dominio que apunte a su IP. Dentro del servidor:

```bash
curl -fsSL https://get.docker.com | sudo sh
git clone https://github.com/Jntorres2001/Los-chiflitos.git
cd Los-chiflitos
sudo bash scripts/instalar.sh
```

Pregunta el dominio, crea las claves, consigue el certificado HTTPS y al final muestra la dirección y el **código de instalación**. Abre los puertos 80 y 443 en el servidor.

## El primer día

1. Abre la dirección. Escribe el código de instalación y crea los dos usuarios: administradora y vendedor.
2. **Más → Productos y precios**: pon el precio de cada producto.
3. **Más → Clientes**: crea a quienes ya deben, y en cada uno toca **Deuda del cuaderno**.
4. **Más → Inventario**: cuenta lo que tienes hoy y escribe lo que costó.
5. En cada producto, **Crear la receta**. Así el sistema sabe cuánto ganas.
6. **Caja → Abrir la caja** con el dinero que hay.

En **Más → Usuarios** decides qué más puede hacer el vendedor. Por ejemplo, abrir y cerrar la caja.

### Ponerlo como app en el celular

- **Android:** en Chrome, los tres puntos → **Agregar a pantalla principal**.
- **iPhone:** en Safari, **Compartir** → **Agregar a inicio**.

Necesita internet para guardar. Si se va la señal, la app lo avisa.

## Copias de seguridad

- **Desde la app:** Más → Ajustes → **Descargar copia**. Guárdala fuera del servidor, por ejemplo en tu Google Drive. Tiene los datos de tus clientes: no la compartas.
- **Servidor propio:** además se guarda una copia diaria en la carpeta `backups`, por 30 días.
- **Volver a una copia** (servidor propio): `sudo bash scripts/restaurar.sh backups/NOMBRE.dump`. Antes de cambiar nada guarda una copia de lo actual.

## Actualizar

- **Railway:** se actualiza solo cuando cambia este repositorio.
- **Servidor propio:** `git pull && sudo bash scripts/instalar.sh`. Los datos no se tocan.

## Cómo hace las cuentas

- Un fiado es venta, pero no es dinero recibido hasta que lo pagan.
- Una transferencia no aumenta el efectivo de la caja.
- Las compras de ingredientes se restan de la ganancia cuando se usan, no dos veces.
- Las inversiones y los retiros personales se muestran aparte de la ganancia.
- Nada confirmado se borra: se anula, y las dos cosas quedan en el historial.

## Para quien programa

React, Vite y TypeScript en `frontend/`. Express, TypeScript y PostgreSQL en `backend/`. Las migraciones de `backend/migrations` se aplican solas al arrancar.

```bash
# Hace falta PostgreSQL con usuario y clave "chiflitos" y las bases chiflitos y chiflitos_test
cd backend && npm ci && npm run dev     # API en el puerto 3000
cd frontend && npm ci && npm run dev    # pantallas, con /api hacia el 3000
cd backend && npm test                  # reglas de dinero e inventario
```

Variables: `DATABASE_URL`, `SETUP_CODE`, `PORT`, `STATIC_DIR` y `SECURE_COOKIES` (`false` solo para probar sin HTTPS).
