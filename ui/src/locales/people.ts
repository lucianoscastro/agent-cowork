/** The People page and a member's shell. Shape: Translations in i18n.tsx (no import, so the server's tests can load this file as it is). */
const translations = {
  'pt-BR': {
    People: 'Pessoas',
    'Member: the cases only': 'Membro: só os casos',
    'Admin: everything': 'Admin: tudo',
    'Remove {user}? They are logged out at once.': 'Remover {user}? A sessão termina na hora.',
    'Role of {user}': 'Papel de {user}',
    'New password': 'Nova senha',
    Set: 'Definir',
    Remove: 'Remover',
    'Each person logs in as themselves: approvals and the Activity log name who acted. The admin of the environment (ADMIN_USERNAME) is always an admin.':
      'Cada pessoa entra com o próprio login: as aprovações e a Atividade registram quem agiu. O admin do ambiente (ADMIN_USERNAME) é sempre admin.',
    'Add a person': 'Adicionar uma pessoa',
    Username: 'Usuário',
    Role: 'Papel',
    Password: 'Senha',
    'At least {n} characters. Give it to the person yourself.': 'Pelo menos {n} caracteres. Entregue-a você mesmo à pessoa.',
    Add: 'Adicionar',
    'Nobody else logs in yet.': 'Ninguém mais entra ainda.',
    Added: 'Adicionado',
    'The case stopped: {error}. An admin can retry it from the Inbox: it resumes from the last saved stage.':
      'O caso parou: {error}. Um admin pode tentar de novo pela Caixa de entrada: ele retoma da última etapa salva.',
  },
  'es-ES': {
    People: 'Personas',
    'Member: the cases only': 'Miembro: solo los casos',
    'Admin: everything': 'Admin: todo',
    'New password': 'Nueva contraseña',
    'Role of {user}': 'Rol de {user}',
    Remove: 'Quitar',
    'Add a person': 'Agregar una persona',
    Username: 'Usuario',
    Role: 'Rol',
    Password: 'Contraseña',
    Add: 'Agregar',
    'Nobody else logs in yet.': 'Nadie más inicia sesión todavía.',
    Added: 'Agregado',
    Set: 'Definir',
    'Remove {user}? They are logged out at once.': '¿Quitar a {user}? Su sesión termina en el acto.',
    'Each person logs in as themselves: approvals and the Activity log name who acted. The admin of the environment (ADMIN_USERNAME) is always an admin.': 'Cada persona inicia sesión con su propio usuario: las aprobaciones y la Actividad registran quién actuó. El admin del entorno (ADMIN_USERNAME) siempre es admin.',
    'At least {n} characters. Give it to the person yourself.': 'Al menos {n} caracteres. Entrégala tú mismo a la persona.',
    'The case stopped: {error}. An admin can retry it from the Inbox: it resumes from the last saved stage.': 'El caso se detuvo: {error}. Un admin puede reintentarlo desde la Bandeja de entrada: retoma desde la última etapa guardada.',
  },
};

export default translations;
