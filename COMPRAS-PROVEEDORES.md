# Compras y proveedores — versión inicial
Integrado en Administración → Reposición → Compras.

- Alta y edición de proveedores: contacto, WhatsApp, correo, sitio, plazo, condiciones y mínimo.
- Carga de precios de compra en ARS unitarios por proveedor. CSV/XLSX o manual. Precio y disponibilidad no se infieren del precio de venta de ALEGON.
- Cruce por ID ALEGON; si no se dispone de ID, se permite solo coincidencia exacta y única de marca y código. Se rechazan registros ambiguos, contradictorios y duplicados.
- Alertas de stock cero/bajo y datos sin configurar. Si no hay cantidad de reposición configurada, se sugiere alcanzar el doble del mínimo; se puede editar. Se excluyen ofertas vencidas, no confirmadas e inactivas. Se inhiben pedidos abiertos y se verifica el mínimo de cada proveedor.
- Borradores agrupados por proveedor, almacenados en las tablas existentes de reposición. Estado borrador, enviado, recibido o cancelado. WhatsApp, correo y copia del texto requieren envío manual. Recepción parcial y costos de flete/impuestos aún no implementados.
- Importación de hasta 2.500 filas para lubricentro. Es una foto completa del inventario; no importar conteos pendientes o coincidencias sin validar. Se prioriza ID ALEGON como clave, se conserva marca y código. Cambiar claves anteriores de código a ID exige revisar reglas y pedidos anteriores.

## Activación segura
Esta rama no cambia la base real ni publica la tienda. El repositorio consultado no incluye la versión reciente del cotizador, por lo que no reemplazar una copia de trabajo más nueva. Revisar e integrar los cambios en el código vigente del panel antes de publicar.

1. Conservar un respaldo privado de las tablas de reposición y de la función Edge desplegada.
2. Preparar una base de pruebas con las tablas existentes. Ejecutar `db/purchasing-setup.sql` allí. Esta instalación SQL revisable agrega tablas privadas, permisos exclusivos de servicio, límite de importación y protección transaccional contra pedidos duplicados. No se ha ejecutado en producción.
3. Desplegar la función Edge `esquiu-api` desde su carpeta completa (incluye `index.ts`, `purchasing.ts`, `defaults.mjs` existente); conservar los secretos de servidor y autenticación existentes. Antes de desplegar, comparar con la versión activa para no borrar funcionalidades nuevas.
4. Verificar acceso de administrador y rechazo anónimo, carga de stock, dos proveedores, listas, vencimiento, creación simultánea, rollback de múltiples borradores, estados, acceso desde celular y envío manual.
5. Publicar el frontend una vez comprobada la API. El backend de producción anterior no reconoce las rutas de compras; no publicar solamente HTML/JS.
6. Importar una exportación completa y vigente de ALEGON con ID, código, marca, descripción, stock y precio de venta. No subir el Excel ni precios comerciales al repositorio público.
7. Configurar mínimos y costos confirmados, probar con pocas referencias antes de usar en el negocio.

## Pruebas locales
`node --test tests/purchasing.test.mjs` comprueba cruce, costos, stock, ofertas y CSV. La vista de demostración utiliza datos ficticios y no conecta con Supabase ni ALEGON. El SQL y la función requieren pruebas en staging.
