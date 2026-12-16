// El controlador valida los datos y decide qué código de estado responder
const producto = require('../models/producto.model.js');
const Categoria = require('../models/modelCategoria.js');
// Validación de datos: nombre obligatorio, precio mayor a 0 y stock no negativo
const datosValidados = (d) => d.nombre && Number(d.precio) > 0 && Number(d.stock) >= 0 && idValido(d.categoria_id);
// Validación de ID: debe ser un número entero mayor a 0
const idValido = (id) => Number.isInteger(Number(id)) && Number(id) > 0;
// La imagen es opcional; si viene, debe ser una URL http(s)
const imagenValida = u => !u || /^https?:\/\/\S+$/i.test(u);

async function listarProductos(req, res) {
  const productos = await producto.listarProductos();
  res.status(200).json(productos);
}

async function obtenerProductoPorId(req, res) {
  const { id } = req.params;
  if (!idValido(id)) {
    return res.status(400).json({ error: 'ID inválido' });
  }
  const encontrado = await producto.obtenerProductoPorId(id);
  if (!encontrado) {
    return res.status(404).json({ error: 'Producto no encontrado' });
  }
  res.status(200).json(encontrado);
}

async function crearProducto(req, res) {
  const { nombre, precio, stock, categoria_id, imagen_url } = req.body ?? {};
  if (!datosValidados({ nombre, precio, stock, categoria_id })) {
    return res.status(400).json({ error: 'Datos inválidos' });
  }
  if (!imagenValida(imagen_url)) {
    return res.status(400).json({ error: 'URL de imagen inválida' });
  }
  // if (!Categoria.idCategoriaValido(categoria_id)) {
 //       return res.status(400).json({ error: 'La categoría no valida' });
  //}
  res.status(201).json(await producto.crearProducto(nombre, precio, stock, categoria_id, imagen_url ?? null));
}

async function actualizarProducto(req, res) {
  const { id } = req.params;
  const { nombre, precio, stock, categoria_id, imagen_url } = req.body ?? {};
  if (!idValido(id)) {
    return res.status(400).json({ error: 'ID inválido' });
  }
  if (!datosValidados({ nombre, precio, stock, categoria_id })) {
    return res.status(400).json({ error: 'Datos inválidos' });
  }
  if (!imagenValida(imagen_url)) {
    return res.status(400).json({ error: 'URL de imagen inválida' });
  }
  //if (!Categoria.idCategoriaValido(categoria_id)) {
  //  return res.status(400).json({ error: 'La categoría no valida' });
//  }
  const actualizado = await producto.actualizarProducto(id, nombre, precio, stock, categoria_id, imagen_url ?? null);
  if (!actualizado) {
    return res.status(404).json({ error: 'Producto no encontrado' });
  }
  res.status(200).json(actualizado);
}

async function eliminarProducto(req, res) {
  const { id } = req.params;
  if (!idValido(id)) {
    return res.status(400).json({ error: 'ID inválido' });
  }
  const filas = await producto.eliminarProducto(id);
  if (filas === 0) {
    return res.status(404).json({ error: 'Producto no encontrado' });
  }
  res.status(204).send();
}

module.exports = {
  listarProductos,
  obtenerProductoPorId,
  crearProducto,
  actualizarProducto,
  eliminarProducto,
};
