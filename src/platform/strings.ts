// Общий словарь платформы (кабинет пациента и приложение клиники): ky — кыргызча, ru — русский,
// en — English. Кыргызские строки написаны без носителя языка — Илим их вычитывает.
// Подключается к общему словарю сайта (shared/strings.ts) под ключами pl.*, поэтому работает
// тот же переключатель языка и тот же t(). Словари кабинета (pt.*) и приложения (st.*) лежат
// рядом с их кодом и подключаются той же registerStrings().
import { STRINGS } from '../shared/strings';
import type { Lang } from '../shared/i18n';

export type Entry = { ky: string; ru: string; en: string };
export const e = (ky: string, ru: string, en: string): Entry => ({ ky, ru, en });
/** Подключить словарь к общему: t('<prefix>.…') */
export function registerStrings(prefix: string, d: Record<string, Entry>) {
  for (const [k, v] of Object.entries(d)) STRINGS[`${prefix}.${k}`] = v;
}

const PL: Record<string, Entry> = {
  proto: e('Прототип', 'Прототип', 'Prototype'),
  optional: e('(милдеттүү эмес)', '(необязательно)', '(optional)'),
  close: e('Жабуу', 'Закрыть', 'Close'),
  cancel: e('Жокко чыгаруу', 'Отмена', 'Cancel'),
  back: e('Артка', 'Назад', 'Back'),
  send: e('Жөнөтүү', 'Отправить', 'Send'),
  copied: e('Көчүрүлдү', 'Скопировано', 'Copied'),
  copyFail: e('Көчүрүү болбоду — текстти колго белгилеп алыңыз', 'Не получилось скопировать — выделите текст вручную', 'Couldn’t copy — select the text by hand'),
  justNow: e('азыр эле', 'только что', 'just now'),
  'dur.m': e('{n} мүн', '{n} мин', '{n} min'),
  'dur.h': e('{n} саат', '{n} ч', '{n} h'),
  'dur.d': e('{n} күн', '{n} дн.', '{n} d'),
  'day.today': e('Бүгүн', 'Сегодня', 'Today'),
  'day.yesterday': e('Кечээ', 'Вчера', 'Yesterday'),
  'day.tomorrow': e('Эртең', 'Завтра', 'Tomorrow'),
  today: e('бүгүн, {t}', 'сегодня, {t}', 'today, {t}'),
  yesterday: e('кечээ, {t}', 'вчера, {t}', 'yesterday, {t}'),
  newN: e('жаңы: {n}', 'новых: {n}', 'new: {n}'),
  you: e('Сиз', 'Вы', 'You'),
  doctorWord: e('Дарыгер', 'Врач', 'Dentist'),
  threadLabel: e('Кат алышуу', 'Переписка', 'Conversation'),
  newMsgs: e('Жаңы билдирүүлөр', 'Новые сообщения', 'New messages'),

  // код из SMS — вход пациента, вход сотрудника, регистрация клиники
  'sms.proto': e('Телефон {p} (прототип)', 'Телефон {p} (прототип)', 'Phone {p} (prototype)'),
  'sms.text': e('Jawview: кирүү коду', 'Jawview: код для входа', 'Jawview sign-in code:'),
  'code.sent': e('Код {p} номерине SMS менен жөнөтүлдү.', 'Отправили SMS с кодом на {p}.', 'We texted a code to {p}.'),
  'code.label': e('SMSтеги код', 'Код из SMS', 'Code from the text'),
  'code.submit': e('Ырастоо', 'Подтвердить', 'Confirm'),
  'code.wrong': e('Код туура эмес. Калган аракеттер: {n}.', 'Код не подходит. Осталось попыток: {n}.', 'Wrong code. Attempts left: {n}.'),
  'code.expired': e('Коддун мөөнөтү бүттү — жаңысын сураңыз.', 'Код устарел — запросите новый.', 'The code has expired — request a new one.'),
  'code.spent': e('Код үч жолу туура келген жок — жаңысын сураңыз.', 'Код не подошёл три раза — запросите новый.', 'The code was wrong three times — request a new one.'),
  'code.resendIn': e('Жаңы код — {s} секунддан кийин', 'Новый код — через {s} с', 'New code in {s} s'),
  'code.resend': e('Кодду кайра жөнөтүү', 'Отправить код ещё раз', 'Send the code again'),
  'code.tries': e('Код 5 мүнөт иштейт, аракеттер — {n}.', 'Код действует 5 минут, попыток — {n}.', 'The code works for 5 minutes, {n} attempts.'),
  'err.sms': e('Бул номерге SMS өтө көп болду. {m} мүнөттөн кийин аракет кылыңыз.', 'Слишком много SMS на этот номер. Попробуйте через {m} мин.', 'Too many texts to this number. Try again in {m} min.'),

  'err.required': e('Милдеттүү талааларды толтуруңуз.', 'Заполните обязательные поля.', 'Please fill in the required fields.'),
  'err.phone': e('Кыргызстандын номери керек, мисалы 0700 123 456.', 'Нужен номер Кыргызстана, например 0700 123 456.', 'Please use a Kyrgyz number, e.g. 0700 123 456.'),
  'err.phoneTaken': e('Бул номер менен Jawview клиникалар үчүн колдонмосуна кирүү бар. Кирүү барагынан кириңиз же башка номер жазыңыз.',
    'С этим номером уже есть вход в Jawview для клиник. Войдите на странице входа или укажите другой номер.',
    'This number already signs in to Jawview for clinics. Sign in on the sign-in page or use another number.'),
  'err.doctor': e('Ушул клиниканын дарыгерин тандаңыз.', 'Выберите врача этой клиники.', 'Choose a dentist from this clinic.'),
  'err.clinic': e('Клиника али текшерүүдө — бейтаптарды жана кызматкерлерди текшерүүдөн кийин кошсо болот.', 'Клиника ещё на проверке — пациентов и сотрудников можно добавлять после неё.', 'The clinic is still under review — patients and staff can be added once it’s verified.'),
  'err.phoneOwn': e('Кесиптешиңиздин номерин өзгөртүүгө болбойт: ал ушул номер менен кирет. Номери алмашса — кирүүсүн өчүрүп, жаңы номер менен кайра кошуңуз.',
    'Номер коллеги изменить нельзя: по нему он входит в приложение. Если номер сменился — отключите доступ и добавьте сотрудника с новым номером.',
    'You can’t change a colleague’s number: it’s how they sign in. If their number changed, turn off their access and add them again with the new number.'),
  'err.full': e('Прототипке мындан ашык батпайт.', 'В прототипе больше не поместится.', 'The prototype can’t hold any more.'),
  'err.patient': e('Бейтап табылган жок.', 'Пациент не найден.', 'Patient not found.'),
  'err.message': e('Билдирүү бош же өтө узун.', 'Сообщение пустое или слишком длинное.', 'The message is empty or too long.'),
  'err.storage': e('Браузердин сактагычы толуп калды — өзгөртүү сакталган жок. Прототиптин барагында демону башынан баштаңыз.',
    'Хранилище браузера переполнено — изменение не сохранено. Сбросьте демо на странице прототипа.',
    'Browser storage is full — the change wasn’t saved. Reset the demo on the prototype page.'),
  'err.study': e('Изилдөөнүн номери — сүрөттүн DICOM-файлынан (сандар жана чекиттер), клиниканын ар бир бейтабында өзүнчө.',
    'Номер исследования — из DICOM-файла снимка (цифры и точки), и у каждого пациента клиники свой.',
    'The study number comes from the scan’s DICOM file (digits and dots), and each patient of the clinic has their own.'),
  'err.denied': e('Бул аракет сиз үчүн жеткиликтүү эмес.', 'Это действие вам недоступно.', 'You can’t do this.'),
  'err.lastAdmin': e('Клиникада жок дегенде бир администратор калышы керек.', 'В клинике должен остаться хотя бы один администратор.', 'The clinic needs at least one administrator.'),
  'err.self': e('Өзүңүздүн администратор укугуңузду жана кирүүңүздү башка администратор өзгөртөт.', 'Свои права администратора и свой доступ меняет другой администратор.', 'Another administrator has to change your own admin rights or access.'),
  'err.hasPatients': e('Адегенде бул дарыгердин бейтаптарын башка дарыгерге өткөрүңүз.', 'Сначала передайте пациентов этого врача другому врачу.', 'First transfer this dentist’s patients to another dentist.'),
  'err.role': e('Жок дегенде бир ролду белгилеңиз: дарыгер же администратор.', 'Отметьте хотя бы одну роль: врач или администратор.', 'Pick at least one role: dentist or administrator.'),
  'err.visit': e('Бул кабыл алуу өзгөрүп калган же өтүп кеткен.', 'Этот приём уже изменился или прошёл.', 'This appointment has already changed or passed.'),
  'err.when': e('Келечектеги күндү жана убакытты тандаңыз, бир жылдан ашпасын.', 'Выберите дату и время в будущем, не дальше чем через год.', 'Choose a future date and time, no more than a year ahead.'),
  'err.after': e('Эмне жасалганын же үйдө эмне кылуу керектигин жазыңыз.', 'Напишите, что сделали или что делать дома.', 'Write what was done or what to do at home.'),
  'err.next': e('Кийинки текшерүүнүн күнү — бүгүндөн тартып эки жылдын ичинде.', 'Дата следующего осмотра — с сегодняшнего дня и не дальше чем через два года.', 'The next check-up date must be from today and within two years.'),
  'err.other': e('Бир нерсе туура эмес болду. Дагы бир жолу аракет кылыңыз.', 'Что-то пошло не так. Попробуйте ещё раз.', 'Something went wrong. Please try again.'),

  'stage.invited': e('Кире элек', 'Ждём входа', 'Not signed in yet'),
  'stage.joined': e('Кирди', 'Вход выполнен', 'Signed in'),
  'stage.waiting': e('Жооп күтүүдө', 'Ждёт ответа', 'Awaiting reply'),
  'stage.answered': e('Жооп берилди', 'Есть ответ', 'Replied'),
  'stage.diagnosed': e('Диагноз коюлду', 'Диагноз поставлен', 'Diagnosed'),
  'role.both': e('Дарыгер жана администратор', 'Врач и администратор', 'Dentist and administrator'),
  'role.doctor': e('Дарыгер', 'Врач', 'Dentist'),
  'role.admin': e('Администратор', 'Администратор', 'Administrator'),

  'dx.caries': e('Кариес', 'Кариес', 'Caries'),
  'dx.pulpitis': e('Пульпит', 'Пульпит', 'Pulpitis'),
  'dx.periodontitis': e('Периодонтит', 'Периодонтит', 'Periodontitis'),
  'dx.impacted': e('Чыкпай калган тиш', 'Ретинированный зуб', 'Impacted tooth'),
  'dx.gingivitis': e('Гингивит', 'Гингивит', 'Gingivitis'),
  'dx.healthy': e('Соо, дарылоо керек эмес', 'Здоров, лечение не нужно', 'Healthy, no treatment needed'),
  'dx.other': e('Башка — планды караңыз', 'Другое — см. план', 'Other — see the plan'),
  'urg.urgent': e('Шашылыш', 'Срочно', 'Urgent'),
  'urg.soon': e('Жакынкы жумаларда', 'В ближайшие недели', 'Within a few weeks'),
  'urg.planned': e('Пландуу түрдө', 'Планово', 'Routine'),

  marksN: e('Сүрөттөгү белгилер: {n}', 'Отметки на снимке: {n}', 'Marks on the scan: {n}'),
  marksChart: e('Белгиленген тиштер', 'Отмеченные зубы', 'Marked teeth'),
  marksOf: e('Бейтаптын белгилери', 'Отметки пациента', 'Patient’s marks'),
  dxWord: e('Диагноз', 'Диагноз', 'Diagnosis'),
  dxTeeth: e('Диагноздогу тиштер: {list}', 'Зубы в диагнозе: {list}', 'Teeth in the diagnosis: {list}'),
  plan: e('Дарылоо планы', 'План лечения', 'Treatment plan'),
  sideR: e('О', 'П', 'R'),
  sideL: e('С', 'Л', 'L'),
  toothName: e('{n} — {kind}, {where}', '{n} — {kind}, {where}', '{n} — {kind}, {where}'),

  'vs.proposed': e('Сунушталды', 'Предложен', 'Proposed'),
  'vs.confirmed': e('Ырасталды', 'Подтверждён', 'Confirmed'),
  'vs.declined': e('Баш тартылды', 'Отклонён', 'Declined'),
  'vs.cancelled': e('Жокко чыгарылды', 'Отменён', 'Cancelled'),
  'visit.offer': e('Дарыгер кабыл алууга чакырат', 'Врач приглашает на приём', 'Your dentist invites you in'),
  'visit.offered': e('Кабыл алуу сунушталды', 'Приём предложен', 'Appointment offered'),
  'visit.youDeclined': e('Сиз келе албайсыз', 'Вы не сможете прийти', 'You can’t come'),
  'visit.declined': e('Бейтап келе албайт', 'Пациент не сможет прийти', 'The patient can’t come'),
  'visit.cancelled': e('Кабыл алуу жокко чыгарылды', 'Приём отменён', 'Appointment cancelled'),
  'visit.ok': e('Кабыл алуу ырасталды', 'Приём подтверждён', 'Appointment confirmed'),
  'visit.past': e('Кабыл алуу өттү', 'Приём прошёл', 'Past appointment'),
  'visit.reason': e('Себеби:', 'Причина:', 'Reason:'),
  'visit.wait': e('Бейтаптын жообун күтөбүз', 'Ждём ответа пациента', 'Waiting for the patient’s answer'),
  'visit.yes': e('Келем', 'Приду', 'I’ll come'),
  'visit.no': e('Келе албайм', 'Не смогу', 'I can’t'),
  'visit.cal': e('Календарга кошуу', 'Добавить в календарь', 'Add to calendar'),
  'visit.cant': e('Келе албай калдым', 'Не смогу прийти', 'I can’t make it'),
  'visit.move': e('Которуу', 'Перенести', 'Reschedule'),
  'visit.cancel': e('Жокко чыгаруу', 'Отменить', 'Cancel'),
  'ev.toYou': e('Эми сизди {name} дарылайт', 'Теперь вас ведёт {name}', '{name} is now your dentist'),
  'ev.toMe': e('Бейтап сизге өткөрүлдү', 'Пациент передан вам', 'This patient was transferred to you'),
  'ev.to': e('Бейтап башка дарыгерге өттү: {name}', 'Пациент передан врачу: {name}', 'Patient transferred to {name}'),
  'pv.you': e('Сиз: ', 'Вы: ', 'You: '),
  'pv.marks': e('сүрөттөгү белгилер ({n})', 'отметки на снимке ({n})', 'marks on the scan ({n})'),
  'pv.dx': e('диагноз «{dx}»', 'диагноз «{dx}»', 'diagnosis “{dx}”'),
  'pv.visit': e('кабыл алуу {w} ({s})', 'приём {w} ({s})', 'appointment {w} ({s})'),
  'pv.event': e('дарыгер алмашты', 'сменился врач', 'dentist changed'),
  'pv.after': e('кабыл алуудан кийинки кеңештер', 'рекомендации после приёма', 'aftercare advice'),
  'after.title': e('Кабыл алуудан кийин', 'После приёма', 'After your visit'),
  'after.done': e('Эмне жасалды', 'Что сделали', 'What we did'),
  'after.recs': e('Үйдө эмне кылуу керек', 'Что делать дома', 'What to do at home'),
  'after.next': e('Кийинки текшерүү: {d}', 'Следующий осмотр: {d}', 'Next check-up: {d}'),

  // демо-раздел сайта для пациентов (patients.html)
  'hub.pt': e('Бейтаптын кабинети', 'Кабинет пациента', 'Patient account'),
  'hub.ptText': e('Карточкадагы код, телефон жана SMS менен кирүү. Кат алышуу менен дарылоо тасмасы, кабыл алуулар жана эскертүүлөр, документтер, бир кабинетте үй-бүлө.',
    'Вход по коду с карточки, телефону и SMS. Лента лечения с перепиской, приёмы и напоминания, документы, семья в одном кабинете.',
    'Sign in with the card code, a phone and a text code. A treatment feed with messages, visits and reminders, documents, the whole family in one account.'),
  'hub.ptWho': e('Сайт — бейтаптар үчүн', 'Сайт — для пациентов', 'The website, for patients'),
  'hub.ptOpen': e('Кабинетти ачуу', 'Открыть кабинет', 'Open the account'),
  'hub.st': e('Jawview клиникалар үчүн', 'Jawview для клиник', 'Jawview for clinics'),
  'hub.stWho': e('Колдонмо — дарыгерлер жана администраторлор үчүн', 'Приложение — для врачей и администраторов', 'The app, for dentists and administrators'),
  'hub.stText': e('Телефон жана SMS-код менен кирүү. Бүгүн эмне кылуу керек, бейтаптар, кат алышуу, диагноздор, кабыл алуулар, команда. Компьютерге жана телефонго орнотулат.',
    'Вход по телефону и коду из SMS. Что сделать сегодня, пациенты, переписка, диагнозы, приёмы, команда. Ставится на компьютер и телефон.',
    'Sign in with a phone number and an SMS code. Today’s work, patients, messages, diagnoses, appointments, the team. Installs on a computer or phone.'),
  'hub.stOpen': e('Колдонмону ачуу', 'Открыть приложение', 'Open the app'),
  'hub.demo': e('Демо-кирүүлөр', 'Демо-входы', 'Demo sign-ins'),
  'hub.code': e('код', 'код', 'code'),
  'hub.phone': e('телефон', 'телефон', 'phone'),
  'hub.sms': e('SMS-код экранда көрүнөт — прототип SMS жөнөтпөйт.', 'Код из SMS показывается на экране — прототип SMS не отправляет.', 'The SMS code is shown on screen — the prototype sends no texts.'),
  'hub.try': e('Бүт жолду беш мүнөттө басып өтүңүз', 'Пройдите весь путь за пять минут', 'Walk the whole journey in five minutes'),
  'hub.t1': e('Колдонмого Айбек болуп кирип, жаңы бейтапты киргизиңиз — коду бар карточка чыгат.', 'Войдите в приложение как Айбек и занесите нового пациента — появится карточка с кодом.', 'Sign in to the app as Aibek and add a new patient — you’ll get a card with a code.'),
  'hub.t2': e('Кабинетке ошол код жана телефон менен кириңиз, ооруган тишти белгилеп, дарыгерге жөнөтүңүз.', 'Войдите в кабинет по этому коду и телефону, отметьте больной зуб и отправьте врачу.', 'Sign in to the account with that code and phone, mark the aching tooth and send it to the dentist.'),
  'hub.t3': e('Айбекке кайтыңыз: билдирүү дароо келет. Жооп бериңиз, диагноз коюңуз, кабыл алууга чакырыңыз.', 'Вернитесь к Айбеку: сообщение придёт сразу. Ответьте, поставьте диагноз, пригласите на приём.', 'Back to Aibek: the message arrives instantly. Reply, give a diagnosis, invite them in.'),
  'hub.t4': e('Бейтап кабыл алууну ырастап, аны телефонунун календарына кошот.', 'Пациент подтверждает приём и добавляет его в календарь телефона.', 'The patient confirms the visit and adds it to their phone’s calendar.'),
  'hub.tip': e('Эки терезени катар ачыңыз — баары дароо шайкештелет.', 'Откройте два окна рядом — всё синхронизируется сразу.', 'Open two windows side by side — everything syncs instantly.'),
  'hub.note': e('Маалыматтар ойдон чыгарылган жана ушул браузерде гана сакталат. Интернетке эч нерсе жөнөтүлбөйт.',
    'Данные выдуманные и хранятся только в этом браузере. Ничего не отправляется в интернет.',
    'All data is made up and stays in this browser. Nothing is sent to the internet.'),
  'hub.reset': e('Демону башынан баштоо', 'Сбросить демо', 'Reset the demo'),
  'hub.resetTitle': e('Демону башынан баштайсызбы?', 'Сбросить демо?', 'Reset the demo?'),
  'hub.resetText': e('Сиз киргизген бейтаптар, билдирүүлөр жана клиникалар өчүрүлөт, бардык кирүүлөр жабылат. Демо-маалыматтар кайра пайда болот.',
    'Добавленные вами пациенты, сообщения и клиники удалятся, все входы закроются. Демо-данные появятся заново.',
    'Patients, messages and clinics you added will be deleted and every sign-in closed. The demo data comes back.'),
  'hub.resetDone': e('Демо башынан башталды', 'Демо сброшено', 'Demo reset'),

  cities: e('Бишкек,Ош,Жалал-Абад,Каракол,Токмок,Нарын,Талас,Баткен,Башка', 'Бишкек,Ош,Джалал-Абад,Каракол,Токмок,Нарын,Талас,Баткен,Другой', 'Bishkek,Osh,Jalal-Abad,Karakol,Tokmok,Naryn,Talas,Batken,Other'),

  // демо-данные: в хранилище всегда по-русски (store.seed), при показе — на языке страницы
  'seed.clinic': e('Демо-стоматология «Тиш»', 'Демо-стоматология «Тиш»', 'Demo dental clinic “Tish”'),
  'seed.city': e('Бишкек', 'Бишкек', 'Bishkek'),
  'seed.address': e('Мисал көчөсү, 1', 'ул. Примерная, 1', '1 Example St.'),
  'seed.hours': e('Дш–Иш, 9:00–19:00', 'Пн–Сб, 9:00–19:00', 'Mon–Sat, 9:00–19:00'),
  'seed.spec1': e('терапевт-стоматолог', 'стоматолог-терапевт', 'general dentist'),
  'seed.spec2': e('хирург-имплантолог', 'хирург-имплантолог', 'oral surgeon, implants'),
  'seed.dr1': e('Айбек Токтогулов', 'Айбек Токтогулов', 'Aibek Toktogulov'),
  'seed.dr2': e('Нурия Абдыкадырова', 'Нурия Абдыкадырова', 'Nuriya Abdykadyrova'),
  'seed.adm': e('Гүлнара Осмонова', 'Гульнара Осмонова', 'Gulnara Osmonova'),
  'seed.p1': e('Бакыт Иванов', 'Бакыт Иванов', 'Bakyt Ivanov'),
  'seed.p2': e('Айгүл Маматова', 'Айгуль Маматова', 'Aigul Mamatova'),
  'seed.p3': e('Эрлан Сыдыков', 'Эрлан Сыдыков', 'Erlan Sydykov'),
  'seed.p4': e('Мээрим Асанова', 'Мээрим Асанова', 'Meerim Asanova'),
  'seed.p5': e('Тимур Бекмуратов', 'Тимур Бекмуратов', 'Timur Bekmuratov'),
  'seed.p6': e('Алия Иванова', 'Алия Иванова', 'Aliya Ivanova'),
  'seed.clinic2': e('«Ак-Тиш» демо-клиникасы', 'Демо-клиника «Ак-Тиш»', 'Demo clinic “Ak-Tish”'),
  'seed.address2': e('Мисал көчөсү, 2', 'ул. Примерная, 2', '2 Example St.'),
  'seed.hours2': e('Дш–Жм, 8:30–18:00', 'Пн–Пт, 8:30–18:00', 'Mon–Fri, 8:30–18:00'),
  'seed.clinic3': e('«Тишик» балдар демо-стоматологиясы', 'Детская демо-стоматология «Тишик»', 'Children’s demo dental clinic “Tishik”'),
  'seed.address3': e('Мисал көчөсү, 3', 'ул. Примерная, 3', '3 Example St.'),
  'seed.hours3': e('Дш–Иш, 9:00–17:00', 'Пн–Сб, 9:00–17:00', 'Mon–Sat, 9:00–17:00'),
  'seed.a1done': e('Кесипкөй тазалоо: тиш таштарын жана кирди алып, жылмаладык.', 'Профессиональная чистка: сняли зубной камень и налёт, отполировали.', 'Professional cleaning: we removed tartar and plaque and polished your teeth.'),
  'seed.a1recs': e('Тишти күнүнө эки жолу эки мүнөттөн тазалаңыз, кечинде — тиш жиби. Бир сутка кофе жана чай ичпеңиз.', 'Чистить зубы дважды в день по две минуты, вечером — зубная нить. Сутки без кофе и чая.', 'Brush twice a day for two minutes, floss in the evening. No coffee or tea for a day.'),
  'seed.m9': e('Кызым муздак ичкенде кыйналат', 'Дочь жалуется, когда пьёт холодное', 'My daughter complains when she drinks something cold'),
  'seed.m10': e('Баштапкы кариес: оюктарды бекитип, фтор-лак менен каптайбыз, бормашинасыз, болжол менен 30 мүнөт.', 'Начальный кариес: запечатать бороздки и покрыть фтор-лаком, без бормашины, около 30 минут.', 'Early caries: we’ll seal the grooves and apply fluoride varnish, no drilling, about 30 minutes.'),
  'seed.a2done': e('46- жана 36-тиштердин оюктарын бекитип, тиштерди фтор-лак менен каптадык.', 'Запечатали бороздки на 46-м и 36-м, покрыли зубы фтор-лаком.', 'We sealed the grooves on 46 and 36 and coated the teeth with fluoride varnish.'),
  'seed.a2recs': e('Эки саат тамак жебеңиз, бүгүн тиш тазалабаңыз. Андан ары — күнүнө эки жолу щётка, таттуу — тамактан кийин гана.', 'Два часа не есть, сегодня не чистить зубы. Дальше — щётка дважды в день, сладкое — только после еды.', 'Don’t eat for two hours and skip brushing today. After that, brush twice a day and have sweets only after meals.'),
  'seed.t1': e('Саламатсызбы! Сүрөтүңүздү карадым.', 'Здравствуйте! Посмотрел ваш снимок.', 'Hello! I’ve looked at your scan.'),
  'seed.t2': e('Кароого келиңиз — ыңгайлуу убакыт табабыз.', 'Приходите на осмотр — подберём удобное время.', 'Come in for a check-up — we’ll find a time that suits you.'),
  'seed.t3': e('Келгенге чейин бул жагы менен чайнабаңыз.', 'До визита не жуйте на этой стороне.', 'Until your visit, avoid chewing on that side.'),
  'seed.t4': e('Саламатсызбы! Сүрөтүңүздү көрдүм.', 'Здравствуйте! Посмотрела ваш снимок.', 'Hello! I’ve had a look at your scan.'),
  'seed.t5': e('Жулгандан кийин: жаакка 15 мүнөттөн муздак кармаңыз, бир сутка ооз чайкабаңыз.', 'После удаления: холод к щеке по 15 минут, сутки не полоскать.', 'After the extraction: something cold on the cheek, 15 minutes at a time; no rinsing for a day.'),
  'seed.m1': e('Үч күндөн бери ооруйт, айрыкча муздактан', 'Болит третий день, особенно от холодного', 'Hurts for three days now, especially with cold'),
  'seed.m2': e('Саламатсызбы! Кайсы жер ооруганын белгиледим. Бул шашылыш бекен?', 'Здравствуйте! Отметил, где болит. Это срочно?', 'Hello! I marked where it hurts. Is it urgent?'),
  'seed.m3': e('Саламатсызбы, Бакыт. Сүрөттү карадым: 36-тиште терең кариес, нерв азырынча тийбеген. 47-тиш жакшы.', 'Здравствуйте, Бакыт. Посмотрел снимок: в 36-м глубокий кариес, нерв пока не задет. 47-й в порядке.', 'Hello Bakyt. I looked at the scan: tooth 36 has deep caries, the nerve isn’t affected yet. 47 is fine.'),
  'seed.m4': e('Кариести дарылоо жана пломба, бир жолу келүү, болжол менен 1 саат. Келгенге чейин бул жагы менен чайнабаңыз.', 'Лечение кариеса и пломба, один визит ~1 час. До визита не жевать на этой стороне.', 'Treat the caries and fill it, one visit of about an hour. Until then, avoid chewing on that side.'),
  'seed.m5': e('Акыл тиштин артындагы бүйлө шишип кетти', 'Десна опухла за зубом мудрости', 'The gum behind my wisdom tooth is swollen'),
  'seed.m6': e('Кутман күн. Акыл тишти жулдуруу керекпи?', 'Добрый день. Нужно ли удалять восьмёрку?', 'Good afternoon. Do I need to have the wisdom tooth removed?'),
  'seed.m7': e('Эмалдын бир бөлүгү сынып түштү', 'Откололся кусочек эмали', 'A small piece of enamel chipped off'),
  'seed.m8': e('Бул эмалдын кичинекей сыныгы, нерв тийбеген. Бир келгенде калыбына келтиребиз.', 'Это небольшой скол эмали, нерв не задет. Восстановим за один визит.', 'It’s a small enamel chip, the nerve isn’t affected. We’ll restore it in one visit.'),
};

/** Подключить общий словарь платформы к словарю сайта: t('pl.…') */
export function registerPlatformStrings() { registerStrings('pl', PL); }

const CITY_KEY = 'cities';
/** Город для показа: хранится по-русски (значение списка), показывается на языке страницы */
export const cities = (l: Lang) => {
  const ru = PL[CITY_KEY].ru.split(','), cur = PL[CITY_KEY][l].split(',');
  return ru.map((v, i) => [v, cur[i] ?? v] as [string, string]);
};
/**
 * Тексты демо-данных на языке страницы. Сравнение — с точной строкой на любом из трёх языков,
 * поэтому то, что ввели люди, показывается как есть (кроме совпадения с демо-текстом слово в слово).
 */
const REV = new Map<string, Entry>();
for (const [k, v] of Object.entries(PL)) if (k.startsWith('seed.')) for (const x of [v.ky, v.ru, v.en]) REV.set(x, v);
{
  const all = (['ky', 'ru', 'en'] as const).map((l) => PL[CITY_KEY][l].split(','));
  all[1].forEach((_, i) => { const v = { ky: all[0][i], ru: all[1][i], en: all[2][i] }; for (const x of [v.ky, v.ru, v.en]) REV.set(x, v); });
}
export const seedText = (s: string, l: Lang) => REV.get(s)?.[l] ?? s;
export const SEED_KEYS = Object.keys(PL).filter((k) => k.startsWith('seed.'));
export const seedRu = (k: string) => PL[k].ru;
export const CITY_COUNT = PL[CITY_KEY].ru.split(',').length;
/** Для проверки словаря в тестах */
export const PL_ENTRIES = PL;
