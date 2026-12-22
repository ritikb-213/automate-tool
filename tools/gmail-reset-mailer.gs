/**
 * TaskFixer password-reset mailer. Runs in your own Google account (script.google.com) and sends from your Gmail.
 * It can only send one fixed message holding a 6-digit code, so it cannot be used to send anything else.
 *
 * Project Settings > Script properties: add MAIL_KEY with a long random value (24+ characters).
 * The same value goes into Render as MAIL_SCRIPT_KEY. Do not write it in this file.
 */
function doPost(e) {
  var reply = function (value) { return ContentService.createTextOutput(JSON.stringify(value)).setMimeType(ContentService.MimeType.JSON); };
  try {
    var key = PropertiesService.getScriptProperties().getProperty('MAIL_KEY') || '';
    var data = JSON.parse(e.postData.contents);
    if (key.length < 24 || data.key !== key) return reply({ ok: false, error: 'wrong key' });
    var to = String(data.to || '');
    var code = String(data.code || '');
    if (!/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]{2,}$/.test(to) || !/^\d{6}$/.test(code)) return reply({ ok: false, error: 'bad request' });
    MailApp.sendEmail({
      to: to,
      name: 'TaskFixer',
      subject: 'Your TaskFixer password code',
      body: 'Your code is ' + code + '\n\nEnter it in TaskFixer to choose a new password. It works for 10 minutes and only once.\n\nIf you did not ask for this, ignore this email. Your password has not changed.'
    });
    return reply({ ok: true });
  } catch (err) {
    return reply({ ok: false, error: 'could not send' });
  }
}

/** Run this once from the editor: it asks for permission to send mail and emails you a test code. */
function testSend() {
  MailApp.sendEmail(Session.getActiveUser().getEmail(), 'TaskFixer mailer works', 'The test code is 123456.');
}
