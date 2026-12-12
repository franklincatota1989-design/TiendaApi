const pool = require('../config/db');

// ─── Función transaccional principal ────────────────────────────────────────
// Encapsula toda la creación del pedido en un único BEGIN / COMMIT.
// Si cualquier paso falla, hace ROLLBACK y lanza el error al controlador.
//
// items: [{ producto_id, cantidad }, ...]
// Devuelve: { ...cabecera, detalle: [...] }
async function crearPedidoCompleto(cliente_id, items) {
    const client = await pool.connect(); // cliente dedicado de la pool
    try {
        await client.query('BEGIN');

        // 1. Cabecera del pedido
        const { rows: [pedido] } = await client.query(
            `INSERT INTO pedidos (cliente_id)
             VALUES ($1)
             RETURNING id, cliente_id, fecha, estado, total`,
            [cliente_id]
        );

        // 2. Una fila de detalle por cada ítem
        //    El precio se copia desde la tabla productos en el mismo INSERT
        const detalle = [];
        for (const it of items) {
            const { rows } = await client.query(
                `INSERT INTO detalle_pedido
                     (pedido_id, producto_id, cantidad, precio_unitario, subtotal)
                 SELECT $1::int, id, $3::int, precio, precio * $3::int
                 FROM   productos
                 WHERE  id = $2 AND activo = true
                 RETURNING producto_id, cantidad, precio_unitario, subtotal`,
                [pedido.id, it.producto_id, it.cantidad]
            );
            // Si el producto no existe o está inactivo, el INSERT no devuelve filas
            if (!rows[0]) {
                throw Object.assign(
                    new Error(`El producto ${it.producto_id} no existe o está inactivo`),
                    { status: 400 }
                );
            }
            detalle.push(rows[0]);
        }

        // 3. Total = suma de subtotales (calculada en la base)
        const { rows: [final] } = await client.query(
            `UPDATE pedidos
             SET total = (
                 SELECT COALESCE(SUM(subtotal), 0)
                 FROM   detalle_pedido
                 WHERE  pedido_id = $1
             )
             WHERE id = $1
             RETURNING id, cliente_id, fecha, estado, total`,
            [pedido.id]
        );

        await client.query('COMMIT');
        return { ...final, detalle };

    } catch (error) {
        await client.query('ROLLBACK');
        throw error; // el controlador decide qué respuesta HTTP enviar
    } finally {
        client.release(); // siempre devuelve el cliente a la pool
    }
}

// ─── Consultas de solo lectura (usan pool directamente) ─────────────────────

// Mis pedidos: solo los del cliente del token
async function listarPedidosDeCliente(cliente_id) {
    const r = await pool.query(
        `SELECT id, fecha, estado, total
         FROM   pedidos
         WHERE  cliente_id = $1
         ORDER  BY id DESC`,
        [cliente_id]
    );
    return r.rows;
}

// Todos los pedidos con el nombre del cliente (para el panel admin)
async function listarTodosPedidos() {
    const r = await pool.query(
        `SELECT p.id, p.cliente_id, c.nombre AS cliente, p.fecha, p.estado, p.total
         FROM   pedidos p
         LEFT JOIN clientes c ON c.id = p.cliente_id
         ORDER  BY p.id DESC`
    );
    return r.rows;
}

// Un pedido: el id Y el dueño deben coincidir (evita IDOR)
async function obtenerPedido(id, cliente_id) {
    const r = await pool.query(
        `SELECT id, cliente_id, fecha, estado, total, codigo
         FROM   pedidos
         WHERE  id = $1 AND cliente_id = $2`,
        [id, cliente_id]
    );
    return r.rows[0]; // undefined si no existe o es de otro cliente
}

async function obtenerPorCodigo(codigo) {
    const r = await pool.query(
        `SELECT p.id, p.fecha, p.estado, p.total, p.entregado_en,
                c.nombre AS cliente
         FROM pedidos p
         JOIN clientes c ON c.id = p.cliente_id
         WHERE p.codigo = $1`,
        [codigo]);
    return r.rows[0];
}
async function entregarPorCodigo(codigo) {
    const r = await pool.query(
        `UPDATE pedidos
         SET estado = 'entregado', entregado_en = NOW()
         WHERE codigo = $1
           AND estado IN ('pendiente', 'pagado', 'enviado')
         RETURNING id, estado, total, entregado_en`,
        [codigo]);
    return r.rows[0];
}

// Actualizar el estado de un pedido (para el panel admin)
async function cambiarEstado(id, estado) {
    const r = await pool.query(
        `UPDATE pedidos
         SET    estado = $1
         WHERE  id = $2
         RETURNING id, cliente_id, fecha, estado, total`,
        [estado, id]
    );
    return r.rows[0];
}
 

// Las líneas del pedido con el nombre del producto (JOIN)
async function obtenerDetalle(pedido_id) {
    const r = await pool.query(
        `SELECT d.producto_id, p.nombre, d.cantidad, d.precio_unitario, d.subtotal
         FROM   detalle_pedido d
         JOIN   productos p ON p.id = d.producto_id
         WHERE  d.pedido_id = $1
         ORDER  BY d.id`,
        [pedido_id]
    );
    return r.rows;
}

module.exports = {
    crearPedidoCompleto,
    listarPedidosDeCliente,
    listarTodosPedidos,
    obtenerPedido,
    obtenerDetalle,
    obtenerPorCodigo,
    entregarPorCodigo,
    cambiarEstado
};
