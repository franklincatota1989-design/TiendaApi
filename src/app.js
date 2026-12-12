// 1. Llamar a Express
const express = require('express');
const path = require('path');
const cors = require('cors'); // 1. Importar cors
// 2. Llamar a las rutas de productos
const productosRoutes = require('./routes/productos.routes.js');
const routesCategoria = require('./routes/routesCategoria.js');
const routesAuth = require('./routes/routesAuth.js');
// arriba, junto a las otras rutas
const routesPedido = require('./routes/routesPedido.js');

// 3. Crear la aplicación y permitir leer JSON en el body
const app = express();
app.use(cors()); // 2. Habilitar CORS para todos los orígenes (o cors({ origin: 'http://localhost:4200' }))
app.use(express.json());

// 4. Rutas de productos
app.use('/productos', productosRoutes);
//Llamar a la ruta de Categoria
app.use('/categorias', routesCategoria);

//Llamar a la ruta de autenticación
app.use('/auth', routesAuth);
// debajo de app.use('/auth', ...) 
app.use('/pedidos', routesPedido);
//Ruta no encontrada (404)
app.use((req, res) => {
    res.status(404).json({ error: 'Ruta no encontrada' });
});

// 5. Manejo de errores
app.use((err, req, res, next) => {
  console.error(err.stack);
  res.status(500).json({ error: 'Error interno del servidor' });
});
//Sirve para exportar la aplicación y poder usarla en otros archivos
module.exports = app;
