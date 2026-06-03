const pool = require("../config/db");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");

exports.login = async (req, res) => {
    const { email, password } = req.body;

    let ip = req.headers["x-forwarded-for"]?.split(",")[0] || req.socket.remoteAddress || "unknown";
    ip = ip.replace("::ffff:", "");

    const userAgent = req.headers["user-agent"];

    console.log("LOGIN IP FINAL:", ip);

    // =========================
    // 1. BUSCAR USUARIO
    // =========================
    const [rows] = await pool.query(
        "SELECT * FROM usuarios WHERE email = ?",
        [email]
    );

    if (rows.length === 0) {
        return res.status(401).json({
            message: "Credenciales inválidas"
        });
    }

    const user = rows[0];

    // =========================
    // PERMISOS USUARIO
    // =========================
    const [permisosRows] = await pool.query(`
        SELECT p.nombre
        FROM usuario_permisos up
        INNER JOIN permisos p ON p.id = up.permiso_id
        WHERE up.usuario_id = ?
    `, [user.id]);

    const permisos = permisosRows.map(p => p.nombre);

    // =========================
    // 2. VALIDAR PASSWORD
    // =========================
    const validPassword = await bcrypt.compare(password, user.password);

    if (!validPassword) {
        return res.status(401).json({
            message: "Credenciales inválidas"
        });
    }

    // =========================
    // 3. CREAR TOKENS (SIN SESSIONS, SIN LOGS)
    // =========================
    const token = jwt.sign(
        { id: user.id, rol: user.rol },
        process.env.JWT_SECRET,
        { expiresIn: "15m" }
    );

    const refreshToken = jwt.sign(
        { id: user.id },
        process.env.JWT_REFRESH_SECRET,
        { expiresIn: "7d" }
    );

    const hashedRefreshToken = await bcrypt.hash(refreshToken, 10);

    // =========================
    // 4. RESPUESTA (SIN COOKIES SECURES, SIN SESIONES)
    // =========================
    const isProduction = process.env.NODE_ENV === "production";

    res.cookie("token", token, {
        httpOnly: true,
        secure: isProduction,
        sameSite: isProduction ? "none" : "lax",
        maxAge: 15 * 60 * 1000
    });

    res.cookie("refreshToken", refreshToken, {
        httpOnly: true,
        secure: isProduction,
        sameSite: isProduction ? "none" : "lax",
        maxAge: 7 * 24 * 60 * 60 * 1000
    });

    console.log("✅ JWT USER:", user.id);
    console.log("✅ LOGIN EXITOSO");

    return res.json({
        id: user.id,
        nombre: user.nombre,
        email: user.email,
        rol: user.rol,
        permisos
    });
};