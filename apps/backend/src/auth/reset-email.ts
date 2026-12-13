const escapeHtml = (value: string) =>
  value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export interface ResetEmail {
  subject: string;
  text: string;
  html: string;
}

/** Link the web app handles: /restablecer/?code=<code>. */
export function resetPasswordUrl(webUrl: string, code: string): string {
  return `${webUrl}/restablecer/?code=${encodeURIComponent(code)}`;
}

/** Password reset message (es-MX), in plain text and HTML. */
export function buildResetEmail(username: string, url: string): ResetEmail {
  const subject = 'Restablece tu contraseña de Despensa';

  const text = [
    `Hola, ${username}:`,
    '',
    'Recibimos una solicitud para restablecer la contraseña de tu cuenta de Despensa.',
    'Abre este enlace para elegir una contraseña nueva:',
    '',
    url,
    '',
    'Si no fuiste tú, ignora este mensaje: tu contraseña no cambiará.',
    '',
    'Despensa',
  ].join('\n');

  const safeUrl = escapeHtml(url);
  const html = `<!doctype html>
<html lang="es-MX">
  <body style="margin:0;padding:24px;font-family:Arial,Helvetica,sans-serif;font-size:16px;line-height:1.5;color:#1f2937;">
    <p>Hola, ${escapeHtml(username)}:</p>
    <p>Recibimos una solicitud para restablecer la contraseña de tu cuenta de Despensa.</p>
    <p>
      <a href="${safeUrl}" style="display:inline-block;padding:12px 20px;border-radius:8px;background:#166534;color:#ffffff;text-decoration:none;font-weight:bold;">Elegir una contraseña nueva</a>
    </p>
    <p>Si el botón no funciona, copia y pega este enlace en tu navegador:<br /><a href="${safeUrl}">${safeUrl}</a></p>
    <p>Si no fuiste tú, ignora este mensaje: tu contraseña no cambiará.</p>
    <p>Despensa</p>
  </body>
</html>`;

  return { subject, text, html };
}
