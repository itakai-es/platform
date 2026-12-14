import type { AppLanguage } from '../settings/settings.types.js'

/**
 * Catálogo de textos de los avisos (Fase 3, punto 3).
 *
 * La plataforma habla diez idiomas y el aviso se compone en el servidor, así
 * que el servidor tiene que saber escribirlo en el idioma de quien lo recibe
 * (`UserSettings.language`). Antes se generaban en castellano y un profesor con
 * la interfaz en gallego o en griego recibía «Nueva entrega por revisar».
 *
 * El texto se resuelve **al crear el aviso** y se guarda ya compuesto, igual que
 * en el correo: si el usuario cambia de idioma después, los avisos antiguos se
 * quedan como estaban. Es el comportamiento normal de un buzón y evita duplicar
 * el catálogo en el frontend.
 *
 * Al añadir un tipo de aviso hay que traducirlo a los diez idiomas: el objeto
 * está tipado para que falte uno sea un error de compilación.
 */

type Translations = Record<AppLanguage, string>

export interface NotificationCopy {
  title: Translations
  message: Translations
}

export const NOTIFICATION_COPY = {
  deadline_reminder: {
    title: {
      es: '«{mission}» termina pronto',
      en: '"{mission}" is due soon',
      ca: '«{mission}» s\'acaba aviat',
      val: '«{mission}» s\'acaba prompte',
      eu: '«{mission}» laster amaitzen da',
      gl: '«{mission}» remata pronto',
      ast: '«{mission}» acaba aína',
      pt: '«{mission}» termina em breve',
      el: 'Η «{mission}» λήγει σύντομα',
      ro: '«{mission}» se încheie curând',
    },
    message: {
      es: 'Te quedan unas {hours} h para completar «{mission}» en {class}.',
      en: 'You have about {hours} h left to complete "{mission}" in {class}.',
      ca: 'Et queden unes {hours} h per completar «{mission}» a {class}.',
      val: 'Et queden unes {hours} h per completar «{mission}» a {class}.',
      eu: '{hours} ordu inguru geratzen zaizkizu «{mission}» osatzeko {class} klasean.',
      gl: 'Quédanche unhas {hours} h para completar «{mission}» en {class}.',
      ast: 'Quédente unes {hours} h pa completar «{mission}» en {class}.',
      pt: 'Faltam-te cerca de {hours} h para completar «{mission}» em {class}.',
      el: 'Σου απομένουν περίπου {hours} ώρες για να ολοκληρώσεις την «{mission}» στο {class}.',
      ro: 'Îți mai rămân aproximativ {hours} h pentru a finaliza «{mission}» la {class}.',
    },
  },
  submission_received: {
    title: {
      es: 'Nueva entrega por revisar',
      en: 'New submission to review',
      ca: 'Nou lliurament per revisar',
      val: 'Nou lliurament per revisar',
      eu: 'Entrega berri bat berrikusteko',
      gl: 'Nova entrega por revisar',
      ast: 'Nueva entrega por revisar',
      pt: 'Nova entrega para rever',
      el: 'Νέα εργασία προς διόρθωση',
      ro: 'Predare nouă de verificat',
    },
    message: {
      es: '{student} ha entregado «{enigma}» en {class}.',
      en: '{student} submitted "{enigma}" in {class}.',
      ca: '{student} ha lliurat «{enigma}» a {class}.',
      val: '{student} ha lliurat «{enigma}» a {class}.',
      eu: '{student} ikasleak «{enigma}» entregatu du {class} klasean.',
      gl: '{student} entregou «{enigma}» en {class}.',
      ast: '{student} entregó «{enigma}» en {class}.',
      pt: '{student} entregou «{enigma}» em {class}.',
      el: 'Ο/Η {student} παρέδωσε «{enigma}» στο {class}.',
      ro: '{student} a predat «{enigma}» la {class}.',
    },
  },
  submission_reviewed: {
    title: {
      es: 'Entrega revisada',
      en: 'Submission reviewed',
      ca: 'Lliurament revisat',
      val: 'Lliurament revisat',
      eu: 'Entrega berrikusita',
      gl: 'Entrega revisada',
      ast: 'Entrega revisada',
      pt: 'Entrega revista',
      el: 'Η εργασία διορθώθηκε',
      ro: 'Predare verificată',
    },
    message: {
      es: 'Tu entrega de «{enigma}» se ha revisado al {percentage} %.',
      en: 'Your submission for "{enigma}" was marked at {percentage}%.',
      ca: 'El teu lliurament de «{enigma}» s\'ha revisat al {percentage} %.',
      val: 'El teu lliurament de «{enigma}» s\'ha revisat al {percentage} %.',
      eu: 'Zure «{enigma}» entrega berrikusi da: % {percentage}.',
      gl: 'A túa entrega de «{enigma}» revisouse ao {percentage} %.',
      ast: 'La to entrega de «{enigma}» revisóse al {percentage} %.',
      pt: 'A tua entrega de «{enigma}» foi avaliada em {percentage} %.',
      el: 'Η εργασία σου «{enigma}» βαθμολογήθηκε στο {percentage} %.',
      ro: 'Predarea ta pentru «{enigma}» a fost evaluată la {percentage} %.',
    },
  },
  class_teacher_added: {
    title: {
      es: 'Te han añadido a una clase',
      en: 'You were added to a class',
      ca: 'T\'han afegit a una classe',
      val: 'T\'han afegit a una classe',
      eu: 'Klase batera gehitu zaituzte',
      gl: 'Engadíronte a unha clase',
      ast: 'Amestáronte a una clase',
      pt: 'Adicionaram-te a uma turma',
      el: 'Σε πρόσθεσαν σε μια τάξη',
      ro: 'Te-au adăugat într-o clasă',
    },
    message: {
      es: '{actor} te ha añadido al profesorado de {class} con el perfil «{profile}» y acceso de {access}.',
      en: '{actor} added you to the teachers of {class} with the "{profile}" profile and {access} access.',
      ca: '{actor} t\'ha afegit al professorat de {class} amb el perfil «{profile}» i accés de {access}.',
      val: '{actor} t\'ha afegit al professorat de {class} amb el perfil «{profile}» i accés de {access}.',
      eu: '{actor} irakasleak {class} klaseko irakasleen artean gehitu zaitu, «{profile}» profilarekin eta {access} sarbidearekin.',
      gl: '{actor} engadiute ao profesorado de {class} co perfil «{profile}» e acceso de {access}.',
      ast: '{actor} amestóte al profesoráu de {class} col perfil «{profile}» y accesu de {access}.',
      pt: '{actor} adicionou-te ao corpo docente de {class} com o perfil «{profile}» e acesso de {access}.',
      el: 'Ο/Η {actor} σε πρόσθεσε στους εκπαιδευτικούς του {class} με το προφίλ «{profile}» και πρόσβαση {access}.',
      ro: '{actor} te-a adăugat în echipa de profesori a clasei {class}, cu profilul «{profile}» și acces de {access}.',
    },
  },
  class_teacher_changed: {
    title: {
      es: 'Ha cambiado tu acceso a una clase',
      en: 'Your access to a class changed',
      ca: 'Ha canviat el teu accés a una classe',
      val: 'Ha canviat el teu accés a una classe',
      eu: 'Klase baterako zure sarbidea aldatu da',
      gl: 'Cambiou o teu acceso a unha clase',
      ast: 'Camudó\'l to accesu a una clase',
      pt: 'O teu acesso a uma turma mudou',
      el: 'Άλλαξε η πρόσβασή σου σε μια τάξη',
      ro: 'Accesul tău la o clasă s-a schimbat',
    },
    message: {
      es: '{actor} ha cambiado tu acceso a {class}: ahora tienes el perfil «{profile}» y acceso de {access}.',
      en: '{actor} changed your access to {class}: you now have the "{profile}" profile and {access} access.',
      ca: '{actor} ha canviat el teu accés a {class}: ara tens el perfil «{profile}» i accés de {access}.',
      val: '{actor} ha canviat el teu accés a {class}: ara tens el perfil «{profile}» i accés de {access}.',
      eu: '{actor} irakasleak {class} klaserako zure sarbidea aldatu du: orain «{profile}» profila eta {access} sarbidea dituzu.',
      gl: '{actor} cambiou o teu acceso a {class}: agora tes o perfil «{profile}» e acceso de {access}.',
      ast: '{actor} camudó\'l to accesu a {class}: agora tienes el perfil «{profile}» y accesu de {access}.',
      pt: '{actor} alterou o teu acesso a {class}: agora tens o perfil «{profile}» e acesso de {access}.',
      el: 'Ο/Η {actor} άλλαξε την πρόσβασή σου στο {class}: τώρα έχεις το προφίλ «{profile}» και πρόσβαση {access}.',
      ro: '{actor} ți-a schimbat accesul la {class}: acum ai profilul «{profile}» și acces de {access}.',
    },
  },
  class_teacher_removed: {
    title: {
      es: 'Ya no estás en una clase',
      en: 'You were removed from a class',
      ca: 'Ja no ets en una classe',
      val: 'Ja no estàs en una classe',
      eu: 'Jada ez zaude klase batean',
      gl: 'Xa non estás nunha clase',
      ast: 'Yá nun tas nuna clase',
      pt: 'Já não estás numa turma',
      el: 'Δεν είσαι πια σε μια τάξη',
      ro: 'Nu mai ești într-o clasă',
    },
    message: {
      es: '{actor} te ha quitado del profesorado de {class}.',
      en: '{actor} removed you from the teachers of {class}.',
      ca: '{actor} t\'ha tret del professorat de {class}.',
      val: '{actor} t\'ha llevat del professorat de {class}.',
      eu: '{actor} irakasleak {class} klaseko irakasleen artetik kendu zaitu.',
      gl: '{actor} quitoute do profesorado de {class}.',
      ast: '{actor} quitóte del profesoráu de {class}.',
      pt: '{actor} retirou-te do corpo docente de {class}.',
      el: 'Ο/Η {actor} σε αφαίρεσε από τους εκπαιδευτικούς του {class}.',
      ro: '{actor} te-a scos din echipa de profesori a clasei {class}.',
    },
  },
  class_ownership_received: {
    title: {
      es: 'Ahora una clase es tuya',
      en: 'A class is now yours',
      ca: 'Ara una classe és teva',
      val: 'Ara una classe és teua',
      eu: 'Klase bat zurea da orain',
      gl: 'Agora unha clase é túa',
      ast: 'Agora una clase ye tuya',
      pt: 'Agora uma turma é tua',
      el: 'Μια τάξη είναι πλέον δική σου',
      ro: 'O clasă este acum a ta',
    },
    message: {
      es: 'Ahora tienes la propiedad de {class}.',
      en: 'You are now the owner of {class}.',
      ca: 'Ara tens la propietat de {class}.',
      val: 'Ara tens la propietat de {class}.',
      eu: 'Orain {class} klasearen jabea zara.',
      gl: 'Agora tes a propiedade de {class}.',
      ast: 'Agora tienes la propiedá de {class}.',
      pt: 'Agora tens a propriedade de {class}.',
      el: 'Η τάξη {class} είναι πλέον δική σου.',
      ro: 'Clasa {class} este acum a ta.',
    },
  },
  // Papelera de clases: a quien tiene la propiedad, unos días antes de la purga.
  class_purge_soon: {
    title: {
      es: 'Una clase de tu papelera se borrará pronto',
      en: 'A class in your trash will be deleted soon',
      ca: 'Una classe de la teva paperera s\'esborrarà aviat',
      val: 'Una classe de la teua paperera s\'esborrarà prompte',
      eu: 'Zure zakarrontziko klase bat laster ezabatuko da',
      gl: 'Unha clase da túa papeleira borrarase pronto',
      ast: 'Una clase de la to papelera va borrase aína',
      pt: 'Uma turma do teu lixo vai ser apagada em breve',
      el: 'Μια τάξη στον κάδο σου θα διαγραφεί σύντομα',
      ro: 'O clasă din coșul tău de gunoi se va șterge curând',
    },
    message: {
      es: 'La clase «{class}» está en tu papelera y se borrará para siempre el {date}. Si quieres conservarla, restáurala antes desde la papelera.',
      en: 'The class "{class}" is in your trash and will be deleted for good on {date}. If you want to keep it, restore it from the trash before then.',
      ca: 'La classe «{class}» és a la teva paperera i s\'esborrarà per sempre el {date}. Si la vols conservar, restaura-la abans des de la paperera.',
      val: 'La classe «{class}» està en la teua paperera i s\'esborrarà per sempre el {date}. Si la vols conservar, restaura-la abans des de la paperera.',
      eu: '«{class}» klasea zure zakarrontzian dago, eta betiko ezabatuko da data honetan: {date}. Gorde nahi baduzu, leheneratu zakarrontzitik lehenago.',
      gl: 'A clase «{class}» está na túa papeleira e borrarase para sempre o {date}. Se a queres conservar, restáuraa antes desde a papeleira.',
      ast: 'La clase «{class}» ta na to papelera y va borrase pa siempre el {date}. Si la quies caltener, restáurala enantes dende la papelera.',
      pt: 'A turma «{class}» está no teu lixo e será apagada para sempre a {date}. Se a quiseres manter, restaura-a antes a partir do lixo.',
      el: 'Η τάξη «{class}» βρίσκεται στον κάδο σου και θα διαγραφεί οριστικά στις {date}. Αν θέλεις να την κρατήσεις, κάνε επαναφορά από τον κάδο πριν από τότε.',
      ro: 'Clasa «{class}» este în coșul tău de gunoi și se va șterge definitiv pe {date}. Dacă vrei s-o păstrezi, restaureaz-o din coșul de gunoi înainte de această dată.',
    },
  },
  // Exportar e importar una clase (bloque 7): a quien lo pidió, al terminar la
  // tarea en segundo plano. Solo en la aplicación, sin correo. Los nombres de
  // los apartados son los de la app (`teacher.classes.detail.settings.management.title`
  // y `common.nav.my_classes`): si cambian allí, cámbialos aquí.
  class_export_ready: {
    title: {
      es: 'La copia de tu clase está lista',
      en: 'Your class export is ready',
      ca: 'La còpia de la teva classe ja està a punt',
      val: 'La còpia de la teua classe ja està a punt',
      eu: 'Zure klasearen kopia prest dago',
      gl: 'A copia da túa clase xa está lista',
      ast: 'La copia de la to clase yá ta llista',
      pt: 'A cópia da tua turma está pronta',
      el: 'Το αντίγραφο της τάξης σου είναι έτοιμο',
      ro: 'Copia clasei tale este gata',
    },
    message: {
      es: 'Ya puedes descargar la copia de «{class}» desde sus ajustes, apartado «Gestión». Estará disponible durante {hours} horas.',
      en: 'You can now download the export of "{class}" from its settings, "Management" section. It will be available for {hours} hours.',
      ca: 'Ja pots baixar la còpia de «{class}» des dels seus ajustos, apartat «Gestió». Estarà disponible durant {hours} hores.',
      val: 'Ja pots descarregar la còpia de «{class}» des dels seus ajustos, apartat «Gestió». Estarà disponible durant {hours} hores.',
      eu: '«{class}» klasearen kopia deskarga dezakezu orain, haren ezarpenetako «Kudeaketa» atalean. {hours} orduz egongo da eskuragarri.',
      gl: 'Xa podes descargar a copia de «{class}» desde os seus axustes, apartado «Xestión». Estará dispoñible durante {hours} horas.',
      ast: 'Yá pues descargar la copia de «{class}» dende los sos axustes, apartáu «Xestión». Va tar disponible {hours} hores.',
      pt: 'Já podes descarregar a cópia de «{class}» nas definições da turma, secção «Gestão». Vai estar disponível durante {hours} horas.',
      el: 'Μπορείς πλέον να κατεβάσεις το αντίγραφο της τάξης «{class}» από τις ρυθμίσεις της, ενότητα «Διαχείριση». Θα είναι διαθέσιμο για {hours} ώρες.',
      ro: 'Acum poți descărca copia clasei «{class}» din setările ei, secțiunea «Administrare». Va fi disponibilă timp de {hours} ore.',
    },
  },
  // La misma copia, pedida con la clase en la papelera: se baja desde la
  // papelera («Descargar copia»), porque la clase no se abre mientras esté en ella.
  // El nombre del botón es el de la app (`teacher.classes.export.trash_cta`).
  class_export_ready_trash: {
    title: {
      es: 'La copia de tu clase está lista',
      en: 'Your class export is ready',
      ca: 'La còpia de la teva classe ja està a punt',
      val: 'La còpia de la teua classe ja està a punt',
      eu: 'Zure klasearen kopia prest dago',
      gl: 'A copia da túa clase xa está lista',
      ast: 'La copia de la to clase yá ta llista',
      pt: 'A cópia da tua turma está pronta',
      el: 'Το αντίγραφο της τάξης σου είναι έτοιμο',
      ro: 'Copia clasei tale este gata',
    },
    message: {
      es: 'Ya puedes descargar la copia de «{class}» desde la papelera, con «Descargar copia». Estará disponible durante {hours} horas.',
      en: 'You can now download the export of "{class}" from the trash, with "Download copy". It will be available for {hours} hours.',
      ca: 'Ja pots baixar la còpia de «{class}» des de la paperera, amb «Baixa una còpia». Estarà disponible durant {hours} hores.',
      val: 'Ja pots descarregar la còpia de «{class}» des de la paperera, amb «Descarregar còpia». Estarà disponible durant {hours} hores.',
      eu: '«{class}» klasearen kopia zakarrontzitik deskarga dezakezu orain, «Deskargatu kopia» sakatuta. {hours} orduz egongo da eskuragarri.',
      gl: 'Xa podes descargar a copia de «{class}» desde a papeleira, con «Descargar copia». Estará dispoñible durante {hours} horas.',
      ast: 'Yá pues descargar la copia de «{class}» dende la papelera, con «Descargar copia». Va tar disponible {hours} hores.',
      pt: 'Já podes descarregar a cópia de «{class}» a partir do lixo, com «Descarregar cópia». Vai estar disponível durante {hours} horas.',
      el: 'Μπορείς πλέον να κατεβάσεις το αντίγραφο της τάξης «{class}» από τον κάδο, με το «Λήψη αντιγράφου». Θα είναι διαθέσιμο για {hours} ώρες.',
      ro: 'Acum poți descărca copia clasei «{class}» din coșul de gunoi, cu «Descarcă o copie». Va fi disponibilă timp de {hours} ore.',
    },
  },
  class_import_done: {
    title: {
      es: 'Clase importada',
      en: 'Class imported',
      ca: 'Classe importada',
      val: 'Classe importada',
      eu: 'Klasea inportatu da',
      gl: 'Clase importada',
      ast: 'Clase importada',
      pt: 'Turma importada',
      el: 'Η τάξη εισήχθη',
      ro: 'Clasă importată',
    },
    message: {
      es: '«{class}» ya está en Mis clases. Si hay algo por revisar, lo verás al abrirla.',
      en: '"{class}" is now in My classes. If anything needs checking, you will see it when you open it.',
      ca: '«{class}» ja és a Les meves classes. Si hi ha res per revisar, ho veuràs en obrir-la.',
      val: '«{class}» ja està en Les meues classes. Si hi ha res per revisar, ho voràs en obrir-la.',
      eu: '«{class}» Nire klaseak atalean dago orain. Zerbait berrikusi behar bada, irekitzean ikusiko duzu.',
      gl: '«{class}» xa está en As miñas clases. Se hai algo por revisar, verálo ao abrila.',
      ast: '«{class}» yá ta en Les mios clases. Si hai daqué por revisar, vas velo al abrila.',
      pt: '«{class}» já está em As minhas turmas. Se houver alguma coisa a rever, vais vê-la ao abri-la.',
      el: 'Η τάξη «{class}» βρίσκεται πλέον στις «Οι τάξεις μου». Αν κάτι χρειάζεται έλεγχο, θα το δεις όταν την ανοίξεις.',
      ro: '«{class}» este acum în Clasele mele. Dacă e ceva de verificat, vei vedea când o deschizi.',
    },
  },
  class_import_failed: {
    title: {
      es: 'No se ha podido importar la clase',
      en: 'The class could not be imported',
      ca: 'No s\'ha pogut importar la classe',
      val: 'No s\'ha pogut importar la classe',
      eu: 'Ezin izan da klasea inportatu',
      gl: 'Non se puido importar a clase',
      ast: 'Nun se pudo importar la clase',
      pt: 'Não foi possível importar a turma',
      el: 'Δεν ήταν δυνατή η εισαγωγή της τάξης',
      ro: 'Clasa nu a putut fi importată',
    },
    message: {
      es: 'No se ha creado ninguna clase ni ha cambiado nada. Puedes volver a intentarlo desde Mis clases.',
      en: 'No class was created and nothing has changed. You can try again from My classes.',
      ca: 'No s\'ha creat cap classe ni ha canviat res. Pots tornar-ho a provar des de Les meves classes.',
      val: 'No s\'ha creat cap classe ni ha canviat res. Pots tornar a intentar-ho des de Les meues classes.',
      eu: 'Ez da klaserik sortu, eta ez da ezer aldatu. Berriro saia zaitezke Nire klaseak ataletik.',
      gl: 'Non se creou ningunha clase nin cambiou nada. Podes tentalo de novo desde As miñas clases.',
      ast: 'Nun se creó nenguna clase nin camudó nada. Pues volver a intentalo dende Les mios clases.',
      pt: 'Não foi criada nenhuma turma e nada mudou. Podes tentar novamente a partir de As minhas turmas.',
      el: 'Δεν δημιουργήθηκε καμία τάξη και δεν άλλαξε τίποτα. Μπορείς να δοκιμάσεις ξανά από τις «Οι τάξεις μου».',
      ro: 'Nu s-a creat nicio clasă și nu s-a schimbat nimic. Poți încerca din nou din Clasele mele.',
    },
  },
} as const satisfies Record<string, NotificationCopy>

export type NotificationCopyKey = keyof typeof NOTIFICATION_COPY

/**
 * Perfil y nivel del profesorado de una clase, para los avisos que los nombran.
 * Van como parámetro traducido: el aviso se compone en el idioma de quien lo recibe.
 */
export const CLASS_TEACHER_PROFILE_LABELS = {
  titular: {
    es: 'Titular',
    en: 'Main teacher',
    ca: 'Titular',
    val: 'Titular',
    eu: 'Titularra',
    gl: 'Titular',
    ast: 'Titular',
    pt: 'Titular',
    el: 'Υπεύθυνος/η',
    ro: 'Titular',
  },
  sustituto: {
    es: 'Sustitución',
    en: 'Substitute',
    ca: 'Substitució',
    val: 'Substitució',
    eu: 'Ordezkoa',
    gl: 'Substitución',
    ast: 'Sustitución',
    pt: 'Substituição',
    el: 'Αναπληρωτής/τρια',
    ro: 'Suplinitor',
  },
  practicas: {
    es: 'Prácticas',
    en: 'Trainee',
    ca: 'Pràctiques',
    val: 'Pràctiques',
    eu: 'Praktikak',
    gl: 'Prácticas',
    ast: 'Práutiques',
    pt: 'Estágio',
    el: 'Πρακτική άσκηση',
    ro: 'Practică',
  },
} as const satisfies Record<string, Translations>

export const CLASS_ACCESS_LABELS = {
  read: {
    es: 'lectura',
    en: 'view-only',
    ca: 'lectura',
    val: 'lectura',
    eu: 'irakurketa',
    gl: 'lectura',
    ast: 'llectura',
    pt: 'leitura',
    el: 'ανάγνωσης',
    ro: 'citire',
  },
  edit: {
    es: 'edición',
    en: 'editing',
    ca: 'edició',
    val: 'edició',
    eu: 'edizio',
    gl: 'edición',
    ast: 'edición',
    pt: 'edição',
    el: 'επεξεργασίας',
    ro: 'editare',
  },
  admin: {
    es: 'administración',
    en: 'admin',
    ca: 'administració',
    val: 'administració',
    eu: 'administrazio',
    gl: 'administración',
    ast: 'alministración',
    pt: 'administração',
    el: 'διαχείρισης',
    ro: 'administrare',
  },
} as const satisfies Record<string, Translations>

/** Etiquetas del botón de los correos. */
export const EMAIL_ACTION_LABELS = {
  view_mission: {
    es: 'Ver la misión',
    en: 'View the mission',
    ca: 'Veure la missió',
    val: 'Veure la missió',
    eu: 'Ikusi misioa',
    gl: 'Ver a misión',
    ast: 'Ver la misión',
    pt: 'Ver a missão',
    el: 'Δες την αποστολή',
    ro: 'Vezi misiunea',
  },
  open: {
    es: 'Abrir en ITAKAI',
    en: 'Open in ITAKAI',
    ca: 'Obrir a ITAKAI',
    val: 'Obrir en ITAKAI',
    eu: 'Ireki ITAKAIn',
    gl: 'Abrir en ITAKAI',
    ast: 'Abrir n\'ITAKAI',
    pt: 'Abrir no ITAKAI',
    el: 'Άνοιγμα στο ITAKAI',
    ro: 'Deschide în ITAKAI',
  },
  open_trash: {
    es: 'Ver la papelera',
    en: 'View the trash',
    ca: 'Mostra la paperera',
    val: 'Vore la paperera',
    eu: 'Ikusi zakarrontzia',
    gl: 'Ver a papeleira',
    ast: 'Ver la papelera',
    pt: 'Ver o lixo',
    el: 'Προβολή του κάδου',
    ro: 'Vezi coșul de gunoi',
  },
} as const satisfies Record<string, Translations>

export type EmailActionKey = keyof typeof EMAIL_ACTION_LABELS

/**
 * Pie de los correos de aviso: dónde se apagan. Nombra la pestaña del perfil del
 * alumnado (`student.profile.tabs.settings`) y la tarjeta, que se llama como el
 * menú (`common.notifications.title`); si cambian en la app, cámbialos aquí.
 */
export const EMAIL_FOOTER: Translations = {
  es: 'Puedes desactivar estos correos en tu perfil, pestaña «Configuración», apartado «Avisos».',
  en: 'You can turn these emails off in your profile, "Settings" tab, "Notifications" section.',
  ca: 'Pots desactivar aquests correus al teu perfil, pestanya «Configuració», apartat «Avisos».',
  val: 'Pots desactivar estos correus en el teu perfil, pestanya «Configuració», apartat «Avisos».',
  eu: 'Mezu hauek zure profilean desaktiba ditzakezu, «Ezarpenak» fitxako «Abisuak» atalean.',
  gl: 'Podes desactivar estes correos no teu perfil, lapela «Configuración», apartado «Avisos».',
  ast: 'Pues desactivar estos correos nel to perfil, pestaña «Configuración», apartáu «Avisos».',
  pt: 'Podes desativar estes emails no teu perfil, separador «Definições», secção «Avisos».',
  el: 'Μπορείς να απενεργοποιήσεις αυτά τα email από το προφίλ σου, καρτέλα «Ρυθμίσεις», ενότητα «Ειδοποιήσεις».',
  ro: 'Poți dezactiva aceste emailuri din profilul tău, fila „Setări”, secțiunea „Notificări”.',
}

export const DEFAULT_LANGUAGE: AppLanguage = 'es'

/**
 * Valor de un `{parametro}`: tal cual (un nombre, un número) o, si es una palabra
 * de la propia aplicación, con su traducción a cada idioma.
 */
export type NotificationParam = string | number | Translations

/** Con qué convenciones se escribe una fecha en cada idioma de la aplicación. */
const DATE_LOCALES: Record<AppLanguage, string> = {
  es: 'es-ES',
  en: 'en-GB',
  ca: 'ca-ES',
  val: 'ca-ES-valencia',
  eu: 'eu-ES',
  gl: 'gl-ES',
  ast: 'ast-ES',
  pt: 'pt-PT',
  el: 'el-GR',
  ro: 'ro-RO',
}

/**
 * Una fecha como parámetro de un aviso, ya escrita en cada idioma («15 de
 * octubre de 2026»). En hora de Madrid, como los demás correos: la plataforma
 * es de centros de España.
 */
export function localizedDate(date: Date): Translations {
  return Object.fromEntries(
    Object.entries(DATE_LOCALES).map(([language, locale]) => [
      language,
      new Intl.DateTimeFormat(locale, { dateStyle: 'long', timeZone: 'Europe/Madrid' }).format(
        date
      ),
    ])
  ) as Translations
}

/** Sustituye `{parametro}` por su valor. Lo que no venga se deja tal cual. */
export function interpolate(template: string, params: Record<string, string | number> = {}) {
  return template.replace(/\{(\w+)\}/g, (match, key) =>
    key in params ? String(params[key]) : match
  )
}

/** Los parámetros en el idioma de quien recibe el aviso. */
function localizeParams(params: Record<string, NotificationParam>, language: AppLanguage) {
  return Object.fromEntries(
    Object.entries(params).map(([key, value]) => [
      key,
      typeof value === 'object' ? (value[language] ?? value[DEFAULT_LANGUAGE]) : value,
    ])
  )
}

/** Compone título y mensaje de un aviso en el idioma del destinatario. */
export function renderNotificationCopy(
  key: NotificationCopyKey,
  language: AppLanguage,
  params: Record<string, NotificationParam> = {}
) {
  const copy = NOTIFICATION_COPY[key]
  const values = localizeParams(params, language)
  return {
    title: interpolate(copy.title[language] ?? copy.title[DEFAULT_LANGUAGE], values),
    message: interpolate(copy.message[language] ?? copy.message[DEFAULT_LANGUAGE], values),
  }
}

export function emailActionLabel(key: EmailActionKey, language: AppLanguage) {
  const labels = EMAIL_ACTION_LABELS[key]
  return labels[language] ?? labels[DEFAULT_LANGUAGE]
}

export function emailFooter(language: AppLanguage) {
  return EMAIL_FOOTER[language] ?? EMAIL_FOOTER[DEFAULT_LANGUAGE]
}
