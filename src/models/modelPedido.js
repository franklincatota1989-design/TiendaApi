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

        // 2. Por cada ítem: restar el stock y crear la línea de detalle
        const detalle = [];
        for (const { producto_id, cantidad } of items) {
            // 2a. Resta el stock SOLO si alcanza (stock >= cantidad).
            //     El UPDATE bloquea la fila: dos compras a la vez no pueden vender lo mismo.
            const s = await client.query(
                `UPDATE productos
                 SET    stock = stock - $2::int
                 WHERE  id = $1 AND activo = true AND stock >= $2::int
                 RETURNING precio`,
                [producto_id, cantidad]
            );

            // 2b. Si no actualizó ninguna fila: no hay stock suficiente o el producto no está
            if (!s.rows[0]) {
                const p = await client.query(
                    'SELECT nombre, stock FROM productos WHERE id = $1 AND activo = true',
                    [producto_id]
                );
                throw Object.assign(
                    new Error(p.rows[0]
                        ? `Stock insuficiente: "${p.rows[0].nombre}" tiene ${p.rows[0].stock} y pediste ${cantidad}`
                        : `El producto ${producto_id} no existe o está inactivo`),
                    { status: p.rows[0] ? 409 : 400 }   // 409: choca con el inventario actual
                );
            }

            // 2c. La línea usa el precio leído de la tabla productos (nunca el del navegador)
            const r = await client.query(
                `INSERT INTO detalle_pedido
                     (pedido_id, producto_id, cantidad, precio_unitario, subtotal)
                 VALUES ($1, $2, $3::int, $4::numeric, $4::numeric * $3::int)
                 RETURNING producto_id, cantidad, precio_unitario, subtotal`,
                [pedido.id, producto_id, cantidad, s.rows[0].precio]
            );
            detalle.push(r.rows[0]);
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
        await client.query('ROLLBACK');   // si un producto falla, el stock de los otros vuelve solo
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

// Actualizar el estado de un pedido (panel admin).
// Si pasa a "cancelado", devuelve al inventario lo que se había restado, en la MISMA transacción.
async function cambiarEstado(id, estado) {
    const client = await pool.connect();
    try {
        await client.query('BEGIN');

        // 1. Leer el estado actual y bloquear el pedido (FOR UPDATE):
        //    si dos admins cancelan a la vez, el segundo espera y no devuelve el stock dos veces
        const { rows: [actual] } = await client.query(
            'SELECT estado FROM pedidos WHERE id = $1 FOR UPDATE', [id]);
        if (!actual) {
            await client.query('ROLLBACK');
            return undefined;                       // el controlador responde 404
        }

        // 2. Reglas: un cancelado no se reactiva (su stock ya volvió) y un entregado no se cancela
        if (actual.estado === 'cancelado' && estado !== 'cancelado') {
            throw Object.assign(new Error('Un pedido cancelado no se puede reactivar'), { status: 409 });
        }
        if (actual.estado === 'entregado' && estado === 'cancelado') {
            throw Object.assign(new Error('Un pedido entregado no se puede cancelar'), { status: 409 });
        }

        // 3. Al cancelar: sumar de vuelta la cantidad de cada línea del detalle
        if (estado === 'cancelado' && actual.estado !== 'cancelado') {
            await client.query(
                `UPDATE productos p
                 SET    stock = p.stock + d.cantidad
                 FROM   detalle_pedido d
                 WHERE  d.pedido_id = $1 AND d.producto_id = p.id`,
                [id]
            );
        }

        // 4. Guardar el nuevo estado
        const { rows: [pedido] } = await client.query(
            `UPDATE pedidos
             SET    estado = $1
             WHERE  id = $2
             RETURNING id, cliente_id, fecha, estado, total`,
            [estado, id]
        );

        await client.query('COMMIT');
        return pedido;
    } catch (error) {
        await client.query('ROLLBACK');
        throw error;
    } finally {
        client.release();
    }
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
