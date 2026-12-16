// Modelo de Pedido y prodcuto
const Pedido = require('../models/modelPedido.js');
const Producto = require('../models/producto.model.js');
const QRCode = require('qrcode');

// Validaciones sencillas
const idValido = id => Number.isInteger(Number(id)) && Number(id) > 0;
const itemValido = it => it && idValido(it.producto_id)
    && Number.isInteger(Number(it.cantidad)) && Number(it.cantidad) > 0;

const codigoValido = c => typeof c === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(c.trim());
const ESTADOS = ['pendiente', 'pagado', 'entregado', 'cancelado']; // Ajusta si usas otros estados en tu BD


// POST /pedidos  ->  body: { items: [ { producto_id, cantidad } ] }
async function crearPedido(req, res) {
    const { items } = req.body ?? {};
    if (!Array.isArray(items) || items.length === 0 || !items.every(itemValido)) {
        return res.status(400).json({
            error: 'Envía items: [{ producto_id, cantidad }] con cantidades mayores a 0'
        });
    }
    try {
        // crearPedidoCompleto maneja BEGIN / COMMIT / ROLLBACK internamente
        const resultado = await Pedido.crearPedidoCompleto(req.usuario.id, items);
        res.status(201).json(resultado);
    } catch (error) {
        console.error(error);
        // El modelo adjunta status 400 (producto no existe) o 409 (stock insuficiente)
        const status = error.status ?? 500;
        const mensaje = status < 500 ? error.message : 'Error interno del servidor';
        res.status(status).json({ error: mensaje });
    }
}
// GET /pedidos  ->  solo los pedidos de quien inició sesión
async function listarMisPedido(req, res) {
    try {
        const pedidos = await Pedido.listarPedidosDeCliente(req.usuario.id);
        res.status(200).json(pedidos);
    } catch (error) {
        console.error(error);
        res.status(500).json({ error: 'Error interno del servidor' });
    }
}

// GET /pedidos/admin/todos  ->  todos los pedidos (solo admin)
async function listarTodos(req, res) {
    try {
        const pedidos = await Pedido.listarTodosPedidos();
        res.status(200).json(pedidos);
    } catch (error) {
        console.error(error);
        res.status(500).json({ error: 'Error interno del servidor' });
    }
}

// GET /pedidos/:id  ->  cabecera + detalle, si el pedido es mío
async function obtenerPedido(req, res) {
    const id = req.params.id;
    if (!idValido(id)) {
        return res.status(400).json({ error: 'ID inválido' });
    }
    try {
        const pedido = await Pedido.obtenerPedido(id, req.usuario.id);
        if (!pedido) {
            // No existe o es de otra persona: la respuesta es la misma
            return res.status(404).json({ error: 'Pedido no encontrado' });
        }
        const detalle = await Pedido.obtenerDetalle(id);
        res.status(200).json({ ...pedido, detalle });
    } catch (error) {
        console.error(error);
        res.status(500).json({ error: 'Error interno del servidor' });
    }
}

// GET /pedidos/:id/qr  ->  el dueño pide el QR de SU pedido
async function generarQR(req, res) {
    const id = req.params.id;
    if (!idValido(id)) {
        return res.status(400).json({ error: 'ID inválido' });
    }
    try {
        const pedido = await Pedido.obtenerPedido(id, req.usuario.id);
        if (!pedido) {
            return res.status(404).json({ error: 'Pedido no encontrado' });
        }
        // 1. Lo que va DENTRO del QR: una URL con el código único
        const base = process.env.APP_URL || `http://localhost:${process.env.PORT || 3000}`;
        const contenido = `${base}/pedidos/verificar/${pedido.codigo}`;
        // 2. Convertir ese texto en imagen
        const opciones = { errorCorrectionLevel: 'M', margin: 2, width: 300 };
        // ?formato=png -> la imagen directa (se ve en Postman)
        if (req.query.formato === 'png') {
            const imagen = await QRCode.toBuffer(contenido, opciones);
            return res.type('png').send(imagen);
        }
        // Por defecto -> JSON con la imagen en base64 (lista para <img src="..."> en Angular)
        const qr = await QRCode.toDataURL(contenido, opciones);
        res.status(200).json({ pedido_id: pedido.id, estado: pedido.estado, contenido, qr });
    } catch (error) {
        console.error(error);
        res.status(500).json({ error: 'Error interno del servidor' });
    }
}

// GET /pedidos/verificar/:codigo  ->  lo que abre el celular al escanear (ruta libre)
async function verificarQR(req, res) {
    const { codigo } = req.params;
    if (!codigoValido(codigo)) {
        return res.status(400).json({ error: 'Código QR inválido' });
    }
    try {
        const pedido = await Pedido.obtenerPorCodigo(codigo);
        if (!pedido) {
            return res.status(404).json({ error: 'Este QR no corresponde a ningún pedido' });
        }
        const detalle = await Pedido.obtenerDetalle(pedido.id);
        res.status(200).json({ ...pedido, detalle });
    } catch (error) {
        console.error(error);
        res.status(500).json({ error: 'Error interno del servidor' });
    }
}

// PATCH /pedidos/verificar/:codigo/entregar  ->  el admin escanea y entrega (una sola vez)
async function entregarPedido(req, res) {
    const { codigo } = req.params;
    if (!codigoValido(codigo)) {
        return res.status(400).json({ error: 'Código QR inválido' });
    }
    try {
        const entregado = await Pedido.entregarPorCodigo(codigo);
        if (entregado) {
            return res.status(200).json({ mensaje: 'Pedido entregado', pedido: entregado });
        }
        // No se actualizó: ¿no existe, o ya estaba entregado/cancelado?
        const pedido = await Pedido.obtenerPorCodigo(codigo);
        if (!pedido) {
            return res.status(404).json({ error: 'Este QR no corresponde a ningún pedido' });
        }
        res.status(409).json({ error: `No se puede entregar: el pedido está ${pedido.estado}` });
    } catch (error) {
        console.error(error);
        res.status(500).json({ error: 'Error interno del servidor' });
    }
}

// PATCH /pedidos/:id/estado  ->  body: { estado }  (solo admin)
async function cambiarEstado(req, res) {
    const id = req.params.id;
    const { estado } = req.body ?? {};
    if (!idValido(id)) {
        return res.status(400).json({ error: 'ID inválido' });
    }
    if (!ESTADOS.includes(estado)) {
        return res.status(400).json({ error: `Estado inválido. Usa: ${ESTADOS.join(', ')}` });
    }
    try {
        const pedido = await Pedido.cambiarEstado(id, estado);
        if (!pedido) {
            return res.status(404).json({ error: 'Pedido no encontrado' });
        }
        res.status(200).json(pedido);
    } catch (error) {
        // 409: cancelar un entregado o reactivar un cancelado
        if (error.status === 409) {
            return res.status(409).json({ error: error.message });
        }
        console.error(error);
        res.status(500).json({ error: 'Error interno del servidor' });
    }
}

module.exports = {
    crearPedido,
    listarMisPedido,
    obtenerPedido,
    listarTodos,
    generarQR,
    verificarQR,
    entregarPedido,
    cambiarEstado
};