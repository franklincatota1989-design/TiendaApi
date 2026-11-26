//Llamar al Router de express (con llaves: solo traemos Router)
const { Router } = require('express');

//Controlador de pedidos y el guardia que revisa el token
const control = require('../controllers/ControllerPedido.js');
const verificarToken = require('../middlewares/verificarToken.js');
//const solo_Admin = require('../middlewares/soloAdmin.js');

const routesPedido = Router();

//Ruta LIBRE: es lo que abre el celular al escanear el QR
routesPedido.get('/verificar/:codigo', control.verificarQR);
routesPedido.get('/admin/todos', verificarToken, control.listarMisPedido);

//Todas las rutas de pedidos piden sesión
routesPedido.post('/', verificarToken, control.crearPedido);
routesPedido.get('/', verificarToken, control.listarMisPedido);
routesPedido.get('/:id', verificarToken, control.obtenerPedido);
routesPedido.get('/:id/qr', verificarToken, control.generarQR);

//Solo admin: entregar con el QR, ver todos y cambiar estado
routesPedido.patch('/verificar/:codigo/entregar', verificarToken, control.entregarPedido);
routesPedido.patch('/:id/estado', verificarToken, control.cambiarEstado);


module.exports = routesPedido;