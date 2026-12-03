# Política de privacidad de GameTracker

**Última actualización: 3 de diciembre de 2026**

Esta política explica cómo GameTracker trata la información cuando utilizas la aplicación móvil o los servicios de GameTracker. La aplicación permite descubrir videojuegos, gestionar una biblioteca y compartir perfiles y actividad con otros usuarios.

## Responsable y contacto

GameTracker es un proyecto publicado por su desarrollador. Para consultas sobre privacidad o solicitudes relacionadas con tus datos, abre una incidencia en el [repositorio público de GameTracker](https://github.com/XaviSerrano/game-tracker/issues). No incluyas contraseñas ni otros datos sensibles en la incidencia.

## Datos que tratamos

Cuando creas una cuenta, tratamos tu nombre de usuario, dirección de correo electrónico, contraseña y fecha de creación. La contraseña se almacena como un hash con salt; no guardamos la contraseña en texto legible. Si añades información al perfil, también tratamos tu biografía y la imagen de avatar que elijas.

Para ofrecer las funciones de biblioteca y comunidad, tratamos los juegos que guardas, su estado, puntuaciones, horas jugadas, fechas y notas; tus juegos favoritos; reseñas, valoraciones y "me gusta"; listas personalizadas; seguimientos y actividad social. Los perfiles, reseñas, listas y actividad pueden ser visibles para otros usuarios de acuerdo con las funciones públicas de la aplicación. No publiques información que no quieras compartir.

Al iniciar sesión, creamos un identificador de sesión. También podemos tratar la dirección IP, el agente de usuario del navegador o dispositivo y eventos básicos de seguridad (por ejemplo, inicios de sesión, errores de autenticación y solicitudes de recuperación) para proteger las cuentas y limitar abusos. La sesión se conserva en una cookie de autenticación en la web y mediante el mecanismo de sesión de la aplicación en Android.

La aplicación necesita conexión a Internet para comunicarse con nuestros servicios y consultar información de videojuegos. No solicitamos permisos de ubicación, cámara ni micrófono en la configuración Android de la aplicación. Si eliges una imagen para tu avatar, esta se procesa para actualizar el perfil.

Si conectas Steam, guardamos el identificador de tu cuenta de Steam y los juegos y horas jugadas que importas a tu biblioteca de GameTracker. La conexión utiliza Steam OpenID; GameTracker no recibe ni almacena tu contraseña de Steam. Para importar la biblioteca, Steam debe permitir que sus detalles de juegos sean consultados.

Si conectas PlayStation, debes proporcionar un token NPSSO temporal de tu propia sesión. GameTracker lo usa únicamente para obtener tokens de acceso de PSN y no lo conserva. Guardamos el token de renovación cifrado para permitir futuras sincronizaciones y los juegos y horas que importes. La integración usa endpoints no oficiales de PlayStation y su disponibilidad puede cambiar.

## Finalidades y base del tratamiento

Usamos estos datos para crear y gestionar cuentas, autenticar sesiones, prestar las funciones de biblioteca y comunidad, mostrar perfiles y contenido compartido, enviar mensajes de recuperación de contraseña cuando se solicitan, mantener la seguridad y operar y mejorar el servicio. El tratamiento de los datos necesarios para la cuenta y sus funciones se basa en la prestación del servicio solicitado; la seguridad y prevención de abusos, en nuestro interés legítimo; y las obligaciones legales, cuando resulten aplicables.

No vendemos datos personales. No utilizamos los datos de la aplicación para publicidad personalizada.

## Proveedores y comunicaciones

Para prestar el servicio, algunos datos pueden ser procesados por proveedores que actúan por cuenta propia o como encargados:

- **Render** aloja el servicio de backend y **PostgreSQL** almacena la información de cuentas y actividad. El proveedor concreto del alojamiento de la base de datos depende de la configuración de despliegue.
- **IGDB, un servicio de Twitch**, proporciona datos de catálogo de videojuegos. Las búsquedas y consultas de catálogo pueden transmitir a IGDB/Twitch los términos o identificadores del juego solicitados y datos técnicos de conexión.
- **Valve/Steam** procesa la autenticación Steam OpenID y las solicitudes del backend para consultar la biblioteca asociada al SteamID conectado.
- **Sony Interactive Entertainment/PlayStation Network** recibe el NPSSO y las solicitudes de autenticación y biblioteca cuando conectas y sincronizas PlayStation.
- **Google Translate** puede recibir el texto de las descripciones de juegos que se solicita traducir y el idioma de destino.
- El proveedor de correo configurado por GameTracker puede tratar tu dirección de correo y el mensaje de recuperación cuando solicitas restablecer la contraseña.
- **Vercel Analytics** se carga en la versión web para obtener métricas de uso del sitio. No forma parte de la aplicación Android nativa.

Estos proveedores pueden tratar datos técnicos como la dirección IP al recibir solicitudes. Sus propios tratamientos se rigen también por sus políticas de privacidad. Los datos pueden procesarse en países distintos del tuyo, con las garantías que sean aplicables al proveedor y a la configuración del servicio.

## Conservación y eliminación

Conservamos los datos de la cuenta mientras permanezca activa. Puedes eliminar tu cuenta desde el perfil de la aplicación. Al hacerlo, se elimina la cuenta y, mediante las relaciones de la base de datos, los datos asociados a biblioteca, perfil, reseñas, listas, seguimientos, sesiones y actividad. Los registros de seguridad pueden conservarse sin asociar a la cuenta (el identificador de usuario se desvincula); la duración de esos registros depende de la configuración operativa y de las copias de seguridad de los proveedores.

Puedes desconectar Steam desde tu perfil. Esto elimina el vínculo con Steam; los juegos ya importados permanecen en tu biblioteca de GameTracker hasta que los elimines o borres tu cuenta.

Puedes desconectar PlayStation desde tu perfil. Esto elimina el token de renovación guardado; los juegos ya importados permanecen en tu biblioteca hasta que los elimines o borres tu cuenta.

También puedes solicitar ayuda o eliminación mediante el canal de contacto indicado arriba si no puedes acceder a la aplicación. Algunas copias de seguridad o registros técnicos pueden permanecer durante el ciclo normal de retención del proveedor antes de su eliminación.

## Seguridad

Aplicamos medidas técnicas razonables, como el hash de contraseñas, sesiones protegidas y conexiones HTTPS en producción. Ningún método de transmisión o almacenamiento puede garantizar seguridad absoluta.

## Menores

GameTracker no está diseñada específicamente para menores de 13 años y no solicita intencionadamente datos personales de menores de esa edad. Si crees que un menor nos ha proporcionado datos, contacta mediante el repositorio indicado para solicitar su revisión y eliminación.

## Tus derechos y cambios

Según tu lugar de residencia, puedes tener derecho a solicitar acceso, rectificación, eliminación, limitación u oposición al tratamiento de tus datos. Puedes ejercer esos derechos desde las funciones de la cuenta o contactándonos mediante el canal indicado.

Podemos actualizar esta política para reflejar cambios en la aplicación o en los requisitos legales. Publicaremos la versión vigente en esta página e indicaremos la fecha de actualización.
