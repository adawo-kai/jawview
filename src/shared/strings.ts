// Словарь интерфейса: ky — кыргызча, ru — русский, en — English.
type Entry = { ky: string; ru: string; en: string };
const e = (ky: string, ru: string, en: string): Entry => ({ ky, ru, en });

export const STRINGS: Record<string, Entry> = {
  brand: e('Тиш', 'Тиш', 'Tish'),
  mm: e('мм', 'мм', 'mm'),
  slice: e('кесилиш', 'срез', 'slice'),
  'viewer.docTitle': e('Тиш — 3D сүрөттү көрүү', 'Тиш — просмотр 3D-снимка', 'Tish — 3D scan viewer'),
  'viewer.openAnother': e('Башка сүрөт ачуу', 'Открыть другой', 'Open another'),
  'viewer.report': e('Дарыгер үчүн отчёт', 'Отчёт для врача', 'Report for your dentist'),
  'viewer.reportShort': e('Отчёт', 'Отчёт', 'Report'),

  // Стартовый экран
  'start.title': e('Сүрөтү бар папканы бул жерге сүйрөп келиңиз', 'Перетащите сюда папку со снимком', 'Drop the folder with your scan here'),
  'start.lead': e(
    'Папканы толугу менен, клиникадан берилген диск же флешкада кандай болсо ошондой. Тиш сүрөттү өзү табат, программаларды жана ашыкча файлдарды өткөрүп жиберет.',
    'Папку целиком, как она лежит на диске или флешке из клиники. Тиш сам найдёт снимок и пропустит программы и лишние файлы.',
    'The whole folder, exactly as it is on the clinic’s disc or USB stick. Tish finds the scan and skips programs and other files.',
  ),
  'start.pickFolder': e('Папка тандоо', 'Выбрать папку', 'Choose folder'),
  'start.pickFiles': e('Файлдарды тандоо', 'Выбрать файлы', 'Choose files'),
  'start.demo': e("Демо-сүрөттү ачуу", "Открыть демо-снимок", "Open the demo scan"),
  'start.privacy': e(
    'Файлдар ушул компьютерде гана окулат. Тиш интернетке эч нерсе жөнөтпөйт.',
    'Файлы читаются только на этом компьютере. Тиш ничего не отправляет в интернет.',
    'Files are read on this computer only. Tish sends nothing to the internet.',
  ),
  'start.discHelp': e('Клиниканын дискинен сүрөттү кантип табам?', 'Где найти снимок на диске из клиники?', 'Where is the scan on the clinic’s disc?'),
  'start.disc1': e(
    'Диск же флешканын ичиндегисин компьютерге көчүрүңүз: дисктен файлдар өтө жай окулат.',
    'Скопируйте содержимое диска или флешки на компьютер: с диска файлы читаются очень медленно.',
    'Copy the disc or USB stick to your computer first: reading straight from a disc is very slow.',
  ),
  'start.disc2': e(
    'DICOM, IMAGES, DATA деген папканы же узун номери бар папканы издеңиз. Ичинде жүздөгөн файл болот, көбүнчө кеңейтүүсүз.',
    'Ищите папку DICOM, IMAGES, DATA или папку с длинным номером. Внутри сотни файлов, часто без расширения.',
    'Look for a folder named DICOM, IMAGES, DATA or a long number. It holds hundreds of files, often with no extension.',
  ),
  'start.disc3': e(
    'Клиника кошуп берген Windows программалары (.exe) керек эмес. Бүт дискти сүйрөп келсеңиз болот: Тиш аларды өткөрүп жиберет.',
    'Программы для Windows (.exe), которые клиника положила рядом, не нужны. Можно перетащить весь диск: Тиш их пропустит.',
    'You don’t need the Windows programs (.exe) the clinic put next to it. You can drop the whole disc: Tish skips them.',
  ),

  // Загрузка
  'load.scan': e('Файлдарды карап жатам…', 'Смотрю файлы…', 'Looking at the files…'),
  'load.headers': e('Сүрөттү издеп жатам…', 'Ищу снимок среди файлов…', 'Finding the scan among the files…'),
  'load.pixels': e('Көлөмдү чогултуп жатам…', 'Собираю объём из срезов…', 'Assembling slices into a volume…'),
  'load.finish': e('Даярдап жатам…', 'Готовлю просмотр…', 'Getting the views ready…'),
  'load.phantom': e('Демо-моделди куруп жатам…', 'Строю демо-модель…', 'Building the demo model…'),
  'load.sample': e('Демо-сүрөттү жүктөп жатам…', 'Загружаю демо-снимок…', 'Loading the demo scan…'),
  'load.count': e('{done} / {total} файл', '{done} из {total}', '{done} of {total}'),
  '3d.preparing': e('3D даярдалууда… {p}%', 'Готовлю 3D… {p}%', 'Preparing 3D… {p}%'),

  // Ошибки
  'err.back': e('Башка папка тандоо', 'Выбрать другую папку', 'Choose another folder'),
  'err.generic.title': e('Сүрөттү ачуу мүмкүн болгон жок', 'Не получилось открыть снимок', 'The scan didn’t open'),
  'err.generic.text': e('Файлдар бузук болушу мүмкүн. Папканы кайра көчүрүп, дагы аракет кылыңыз.', 'Возможно, файлы повреждены. Скопируйте папку с диска заново и попробуйте ещё раз.', 'The files may be damaged. Copy the folder from the disc again and retry.'),
  'err.empty.title': e('Папка бош', 'В папке нет файлов снимка', 'No scan files in this folder'),
  'err.empty.text': e('Тандалган жерде DICOM файлдары жок. Дисктен DICOM же IMAGES папкасын издеңиз.', 'В выбранном месте нет файлов DICOM. Найдите на диске папку DICOM или IMAGES.', 'There are no DICOM files here. Look for a DICOM or IMAGES folder on the disc.'),
  'err.no-dicom.title': e('DICOM файлдары табылган жок', 'Файлы DICOM не найдены', 'No DICOM files found'),
  'err.no-dicom.text': e('{skipped} файл каралды, бирок алардын арасында томография сүрөтү жок. Башка папканы тандап көрүңүз.', 'Просмотрено файлов: {skipped}. Среди них нет снимка томографии. Попробуйте другую папку.', 'Checked {skipped} files, none of them is a CT scan. Try another folder.'),
  'err.compressed.title': e('Файлдар кысылган ({detail})', 'Файлы сжаты ({detail})', 'The files are compressed ({detail})'),
  'err.compressed.text': e(
    'Бул версия кысылбаган DICOM жана RLE форматтарын окуйт. Клиникадан сүрөттү кысуусуз жазып берүүнү сураныңыз — бул бир мүнөттүк иш.',
    'Эта версия читает несжатый DICOM и RLE. Попросите клинику записать снимок без сжатия: это минута работы. Поддержка {detail} будет в следующей версии.',
    'This version reads uncompressed DICOM and RLE. Ask the clinic to export the scan without compression: it takes a minute. {detail} support is coming next.',
  ),
  'err.big-endian.title': e('Эски формат (Big Endian)', 'Устаревший формат (Big Endian)', 'Legacy format (Big Endian)'),
  'err.big-endian.text': e('Клиникадан сүрөттү стандарттуу форматта кайра жазып берүүнү сураныңыз.', 'Попросите клинику пересохранить снимок в стандартном формате.', 'Ask the clinic to re-export the scan in a standard format.'),
  'err.memory.title': e('Сүрөт өтө чоң', 'Снимок слишком большой для этого браузера', 'The scan is too large for this browser'),
  'err.memory.text': e('Башка өтмөктөрдү жаап, Chrome же Edge менен кайра аракет кылыңыз.', 'Закройте другие вкладки и попробуйте в Chrome или Edge на компьютере с 8 ГБ памяти и больше.', 'Close other tabs and try Chrome or Edge on a computer with 8 GB of memory or more.'),
  'err.no-pixels.title': e('Сүрөт жок', 'В файлах нет изображения', 'The files contain no image'),
  'err.no-pixels.text': e('Бул папкада отчёттор гана бар окшойт. Сүрөттөрү бар папканы табыңыз.', 'Похоже, здесь только служебные файлы. Найдите папку с изображениями.', 'Looks like service files only. Find the folder with the images.'),

  // Раскладки и плоскости
  'layout.grid': e("Кесилиштер", "Срезы", "Slices"),
  'layout.pano': e('Панорама', 'Панорама', 'Panorama'),
  'layout.3d': e("3D тиштер", "Зубы в 3D", "Teeth in 3D"),
  'plane.axial': e('Аксиалдык', 'Аксиальный', 'Axial'),
  'plane.coronal': e('Корональдык', 'Корональный', 'Coronal'),
  'plane.sagittal': e('Сагиталдык', 'Сагиттальный', 'Sagittal'),
  'plane.3d': e('3D', '3D', '3D'),

  // Инструменты
  'tool.pointer': e('Кайчылаш (V)', 'Перекрестие (V)', 'Crosshair (V)'),
  'tool.wl': e('Контраст (W)', 'Контраст (W)', 'Contrast (W)'),
  'tool.pan': e('Жылдыруу (H)', 'Сдвиг (H)', 'Pan (H)'),
  'tool.ruler': e('Сызгыч (L)', 'Линейка (L)', 'Ruler (L)'),
  'tool.angle': e('Бурч (A)', 'Угол (A)', 'Angle (A)'),
  'tool.arch': e('Панорама үчүн дуга (D)', 'Дуга для панорамы (D)', 'Arch for panorama (D)'),
  'tool.reset': e('Көрүнүштү калыбына келтирүү (R)', 'Сбросить масштаб (R)', 'Reset zoom (R)'),
  'tool.invert': e('Инверсия (I)', 'Инверсия (I)', 'Invert (I)'),
  'tool.shot': e('Скриншот (S)', 'Скриншот (S)', 'Screenshot (S)'),
  'tool.clear': e('Өлчөөлөрдү өчүрүү (Del)', 'Удалить измерения (Del)', 'Delete measurements (Del)'),
  'tool.help': e('Башкаруу (?)', 'Управление (?)', 'Controls (?)'),
  'shot.saved': e('Скриншот сакталды', 'Скриншот сохранён', 'Screenshot saved'),

  // Боковая панель
  'tab.study': e('Сүрөт', 'Снимок', 'Scan'),
  'tab.3d': e('3D', '3D', '3D'),
  'tab.teeth': e('Тиштер', 'Зубы', 'Teeth'),
  'tab.guide': e('Колдонмо', 'Гид', 'Guide'),
  'side.contrast': e('Контраст', 'Контраст', 'Contrast'),
  'side.measure': e('Өлчөөлөр', 'Измерения', 'Measurements'),
  'side.info': e('Сүрөт тууралуу', 'О снимке', 'About the scan'),
  'wl.bone': e('Сөөк', 'Кость', 'Bone'),
  'wl.teeth': e('Тиштер', 'Зубы', 'Teeth'),
  'wl.soft': e('Жумшак ткандар', 'Мягкие ткани', 'Soft tissue'),
  'wl.auto': e('Авто', 'Авто', 'Auto'),
  'wl.full': e('Толук диапазон', 'Весь диапазон', 'Full range'),
  'wl.center': e('Деңгээл', 'Уровень', 'Level'),
  'wl.width': e('Туурасы', 'Ширина', 'Width'),
  'wl.short': e('Контраст', 'Окно', 'Window'),
  'wl.hint': e('Тезирээк: кесилиште чычкандын оң баскычы менен тартыңыз.', 'Быстрее: тяните правой кнопкой мыши по срезу.', 'Faster: drag with the right mouse button on a slice.'),
  'opt.smooth': e('Чоңойтконда жылмалоо', 'Сглаживание при увеличении', 'Smooth when zoomed in'),
  'opt.hideName': e('Бейтаптын атын жашыруу', 'Скрывать имя пациента', 'Hide patient name'),
  'measure.empty': e('Сызгычты (L) же бурчту (A) тандап, кесилиште чекиттерди белгилеңиз.', 'Выберите линейку (L) или угол (A) и отметьте точки на срезе.', 'Pick the ruler (L) or angle (A) and mark points on a slice.'),
  'measure.cleared': e('Өлчөөлөр өчүрүлдү', 'Измерения удалены', 'Measurements deleted'),
  'probe.value': e('тыгыздык', 'плотность', 'density'),

  // Метаданные
  'meta.source': e('Булак', 'Источник', 'Source'),
  'meta.patient': e('Бейтап', 'Пациент', 'Patient'),
  'meta.birth': e('Туулган күнү', 'Дата рождения', 'Date of birth'),
  'meta.date': e('Изилдөө күнү', 'Дата исследования', 'Scan date'),
  'meta.device': e('Аппарат', 'Аппарат', 'Scanner'),
  'meta.modality': e('Түрү', 'Модальность', 'Modality'),
  'meta.size': e('Өлчөмү, воксель', 'Размер, воксели', 'Size, voxels'),
  'meta.voxel': e('Воксель', 'Воксель', 'Voxel'),
  'meta.extent': e('Аянты', 'Охват', 'Field of view'),
  'meta.files': e('Файлдар', 'Файлов', 'Files'),
  'meta.format': e('Формат', 'Формат', 'Encoding'),
  'meta.units': e('Бирдиктер', 'Единицы', 'Units'),
  'meta.raw': e('калибровкасыз', 'без калибровки', 'uncalibrated'),
  'study.patientHidden': e('Бейтап', 'Пациент', 'Patient'),
  'demo.title': e('Демо-модель', 'Демо-модель', 'Demo model'),
  'demo.sub': e('синтетикалык, адамдын сүрөтү эмес', 'синтетическая, не снимок человека', 'synthetic, not a real person'),
  'demo.source': e('Синтетикалык модель (Тиш)', 'Синтетическая модель (Тиш)', 'Synthetic model (Tish)'),
  'demo.note36': e('Каналдар пломбаланган — 3D режиминде алтын түстө көрүнөт.', 'Каналы запломбированы — в 3D видны золотым.', 'Root canals filled: shown in gold in 3D.'),
  'demo.note46': e('Пломбаны алмаштыруу керекпи?', 'Пломбу нужно менять?', 'Does this filling need replacing?'),
  'demo.note47': e('Имплант.', 'Имплант.', 'Implant.'),
  'demo.note26': e('Металл коронка.', 'Металлическая коронка.', 'Metal crown.'),
  'warn.multi-series': e('Папкада бир нече сериялар бар — эң чоңу ачылды.', 'В папке несколько серий — открыта самая большая.', 'Several series found: the largest one is open.'),
  'warn.mixed-size': e('Өлчөмү башка кадрлар өткөрүлдү.', 'Кадры другого размера пропущены.', 'Frames of a different size were skipped.'),
  'warn.non-axial': e('Ориентациясы стандарттуу эмес: тегиздиктердин аталышы туура эмес болушу мүмкүн.', 'Нестандартная ориентация: подписи плоскостей могут не совпадать.', 'Unusual orientation: plane labels may not match.'),
  'warn.no-position': e('Кесилиштердин координаттары жок — номери боюнча иреттелди.', 'Нет координат срезов — порядок по номерам.', 'No slice positions: ordered by number.'),
  'warn.duplicates': e('Кайталанган кесилиштер өткөрүлдү.', 'Повторяющиеся срезы пропущены.', 'Duplicate slices were skipped.'),
  'warn.irregular': e('Кесилиштердин ортосундагы аралык бирдей эмес — өлчөөлөр так болбошу мүмкүн.', 'Шаг между срезами неравномерный — измерения по высоте могут быть неточны.', 'Uneven slice spacing: vertical measurements may be off.'),
  'warn.no-spacing': e('Пикселдин өлчөмү көрсөтүлгөн эмес — миллиметрлер так эмес.', 'Не указан размер пикселя — миллиметры неточны.', 'Pixel size missing: millimetres are not reliable.'),
  'warn.downsampled': e('Сүрөт абдан чоң — эс тутум үчүн эки эсе кичирейтилди.', 'Снимок очень большой — уменьшен вдвое, чтобы поместиться в память.', 'Very large scan: halved to fit in memory.'),

  // 3D
  'tool.pointer.s': e("Чекит", "Точка", "Point"),
  'tool.wl.s': e("Контраст", "Контраст", "Contrast"),
  'tool.pan.s': e("Жылдыруу", "Сдвиг", "Move"),
  'tool.ruler.s': e("Сызгыч", "Линейка", "Ruler"),
  'tool.angle.s': e("Бурч", "Угол", "Angle"),
  'tool.arch.s': e("Дуга", "Дуга", "Arch"),
  'tool.reset.s': e("Кайтаруу", "Сброс", "Reset"),
  'tool.invert.s': e("Инверсия", "Инверсия", "Invert"),
  'tool.shot.s': e("Скриншот", "Скриншот", "Screenshot"),
  'tool.clear.s': e("Өчүрүү", "Стереть", "Clear"),
  'tool.help.s': e("Жардам", "Помощь", "Help"),
  '3d.howto': e("Буруу үчүн сүйрөңүз, жакындатуу үчүн чычкандын дөңгөлөгүн айлантыңыз. Тишти тандоо үчүн аны басыңыз.", "Тяните, чтобы повернуть. Колесо мыши приближает. Нажмите на зуб, чтобы выбрать его.", "Drag to turn. The mouse wheel zooms. Click a tooth to select it."),
  '3d.rotate': e("Айландыруу", "Вращать", "Spin"),
  '3d.labelsShort': e("Номерлер", "Номера", "Numbers"),
  '3d.reset': e("Баштапкы абал", "Сброс", "Reset"),
  't3.show': e("Эмнени көрсөтүү", "Что показать", "What to show"),
  '3d.glassOff': e("жашыруу", "скрыть", "hide"),
  '3d.glassOn': e("көрсөтүү", "показать", "show"),
  't3.pick': e("Тишти тандаңыз", "Выберите зуб", "Pick a tooth"),
  't3.pickHint': e("Төмөнкү схемада же түз эле 3D-моделде.", "На схеме ниже или прямо на 3D-модели.", "On the chart below or right on the 3D model."),
  '3d.toSlices': e("Ушул тиш аркылуу кесилиштер", "Срезы через этот зуб", "Slices through this tooth"),
  'teeth.noteTitle': e("Дарыгер үчүн жазуу", "Заметка для врача", "Note for your dentist"),
  '3d.advanced': e("Кошумча: 3D режимдери, кесүү, сапат", "Дополнительно: режимы 3D, обрезка, качество", "More: 3D modes, cropping, quality"),
  'teeth.upperJaw': e("Үстүңкү жаак", "Верхняя челюсть", "Upper jaw"),
  'teeth.lowerJaw': e("Астыңкы жаак", "Нижняя челюсть", "Lower jaw"),
  't3.notOnScan': e("сүрөттө жок", "нет на снимке", "not on the scan"),
  't3.assign': e("Бул тишти 3D-моделде басыңыз — сүрөттө белгиленет.", "Нажмите на этот зуб на 3D-модели, чтобы отметить его на снимке.", "Click this tooth on the 3D model to mark it on the scan."),
  't3.assigned': e("{n}-тиш сүрөттө белгиленди.", "Зуб {n} отмечен на снимке.", "Tooth {n} is marked on the scan."),
  't3.onScan': e("{name}. Кесилиштер ушул тишке өттү.", "{name}. Срезы перешли к этому зубу.", "{name}. The slices moved to this tooth."),
  't3.unknown': e("Бул тиштин номери белгисиз. Аны схемадан тандаңыз — номер ушул тишке берилет.", "Номер этого зуба неизвестен. Выберите его на схеме — номер закрепится за этим зубом.", "This tooth’s number is unknown. Pick it on the chart and the number will stick to this tooth."),
  'demo.pickTitle': e("Өз сүрөтүңүз жокпу? Демо-сүрөттү ачыңыз:", "Нет своего снимка? Откройте демо:", "No scan of your own? Open a demo:"),
  'sample.1.name': e("Бардык тиштер", "Все зубы", "All teeth"),
  'sample.1.desc': e("Өз тиштери, пломба жана коронка жок", "Свои зубы, без пломб и коронок", "Natural teeth, no fillings or crowns"),
  'sample.1.title': e("Демо: бардык тиштер", "Демо: все зубы", "Demo: all teeth"),
  'sample.2.name': e("Коронкалар менен", "С коронками", "With crowns"),
  'sample.2.desc': e("Металл 3D-де алтын түстө көрүнөт", "Металл в 3D виден золотым", "Metal shows gold in 3D"),
  'sample.2.title': e("Демо: коронкалар менен", "Демо: с коронками", "Demo: with crowns"),
  'marks.title': e("Менин белгилерим", "Мои отметки", "My marks"),
  'marks.report': e("Дарыгерге көрсөтүү: отчётту ачуу", "Показать врачу: открыть отчёт", "Show the dentist: open the report"),
  'marks.hint': e("Белги дарыгер үчүн отчётко кирет. «Ооруйт» жана «Дарыгерге суроо» башында болот.", "Отметка попадёт в отчёт для врача. «Беспокоит» и «Вопрос врачу» будут в начале.", "Marks go into the report for your dentist. “Bothers me” and “Ask the dentist” come first."),
  'marks.legend': e("Белгилер", "Обозначения", "Legend"),
  'tour.count': e("{n}-кадам, бардыгы {total}", "Шаг {n} из {total}", "Step {n} of {total}"),
  'tour.next': e("Андан ары", "Далее", "Next"),
  'tour.back': e("Артка", "Назад", "Back"),
  'tour.done': e("Түшүнүктүү", "Понятно", "Got it"),
  'tour.skip': e("Өткөрүп жиберүү", "Пропустить", "Skip"),
  'tour.again': e("Кеңештерди кайра көрсөтүү", "Показать подсказки снова", "Show the tips again"),
  'tour.againText': e("Программа боюнча кыскача экскурсия: бир мүнөткө жетпейт.", "Короткая экскурсия по программе: меньше минуты.", "A short tour of the app: under a minute."),
  'tour.s1': e("Бул сиздин тиштериңиз 3D форматында. Буруш үчүн чычкан же манжа менен тартыңыз. Жакындатуу үчүн — чычкандын дөңгөлөгү же эки манжа.", "Это ваши зубы в 3D. Чтобы повернуть, тяните мышью или пальцем. Чтобы приблизить — колесо мыши или два пальца.", "These are your teeth in 3D. Drag with the mouse or a finger to turn them. Zoom with the mouse wheel or two fingers."),
  'tour.s2': e("Үстүнкү же астыңкы тиштерди өзүнчө көрсөтүңүз — ошондо чайноочу бети жакшы көрүнөт.", "Покажите только верхние или только нижние зубы — так видна жевательная поверхность.", "Show only the upper or only the lower teeth to see the chewing surfaces."),
  'tour.s3': e("Тиштердин айланасындагы сөөк. Солго жылдырсаңыз — тиштер гана калат, оңго — сөөк көрүнөт.", "Кость вокруг зубов. Сдвиньте влево — останутся только зубы, вправо — будет видна кость.", "The bone around the teeth. Slide left to see only the teeth, right to see the bone."),
  'tour.s4': e("Бул жерден же моделден тишти басыңыз. Аны өзүнчө көрүп, «Ооруйт» же «Дарыгерге суроо» деген белги коё аласыз.", "Нажмите на зуб здесь или на модели. Его можно показать отдельно и поставить отметку «Беспокоит» или «Вопрос врачу».", "Tap a tooth here or on the model. You can view it on its own and mark it “Bothers me” or “Ask the dentist”."),
  'tour.s5': e("«Кесилиштер» жана «Панорама» — дарыгерге тааныш көрүнүштөр. Сүрөттү дарыгер менен бирге карап жатканда пайдалуу.", "«Срезы» и «Панорама» — привычные для врача виды. Пригодятся, когда смотрите снимок вместе с врачом.", "“Slices” and “Panorama” are the views dentists are used to. Handy when you look at the scan together."),
  'tour.s6': e("Эки сүрөттү катар салыштырыңыз, мисалы, дарылоого чейин жана кийин.", "Сравните два снимка рядом, например до и после лечения.", "Compare two scans side by side, for example before and after treatment."),
  'tour.s7': e("Дарыгер үчүн отчёт: сүрөттөр, белгилериңиз жана суроолоруңуз бир баракта. Басып чыгарыңыз же PDF кылып сактаңыз.", "Отчёт для врача: снимки, ваши отметки и вопросы на одном листе. Распечатайте или сохраните в PDF.", "A report for your dentist: images, your marks and questions on one page. Print it or save it as PDF."),
  'cmp.btn': e("Салыштыруу", "Сравнить", "Compare"),
  'cmp.title': e("Башка сүрөт менен салыштыруу", "Сравнить с другим снимком", "Compare with another scan"),
  'cmp.lead': e("Экинчи сүрөттү ачыңыз, мисалы, дарылоого чейин тартылганын. Ал жанына коюлат жана экөө тең бирге бурулат.", "Откройте второй снимок, например сделанный до лечения. Он встанет рядом, и оба будут поворачиваться вместе.", "Open a second scan, for example one taken before treatment. It appears alongside, and both turn together."),
  'cmp.note': e("Сүрөттөр автоматтык түрдө дал келтирилбейт: буруу жана жакындатуу жалпы, бирок аппараттагы баштын абалы башкача болушу мүмкүн.", "Снимки не совмещаются автоматически: поворот и приближение у них общие, но положение головы в аппарате могло отличаться.", "The scans are not aligned automatically: they share rotation and zoom, but the head may have been positioned differently in the scanner."),
  'cmp.cancel': e("Жокко чыгаруу", "Отмена", "Cancel"),
  'cmp.close': e("Салыштырууну жабуу", "Закрыть сравнение", "Close comparison"),
  'cmp.demo': e("Демо: {name}", "Демо: {name}", "Demo: {name}"),
  'cmp.loading': e("Экинчи сүрөт ачылууда…", "Открываю второй снимок…", "Opening the second scan…"),
  'cmp.fail': e("Экинчи сүрөттү ачуу мүмкүн болгон жок. Башка папканы тандап көрүңүз.", "Не получилось открыть второй снимок. Попробуйте выбрать другую папку.", "Could not open the second scan. Try choosing another folder."),
  'cmp.scan': e("Экинчи сүрөт", "Второй снимок", "Second scan"),
  'start.titleTouch': e("Сүрөтүңүздү ачыңыз", "Откройте свой снимок", "Open your scan"),
  'start.leadTouch': e("Сүрөттүн файлдарын же ZIP-архивди тандаңыз — мисалы, клиника WhatsApp же Telegram аркылуу жөнөткөнүн.", "Выберите файлы снимка или ZIP-архив — например, тот, что клиника прислала в WhatsApp или Telegram.", "Choose the scan files or a ZIP archive, for example one your clinic sent via WhatsApp or Telegram."),
  'usb.hint': e("Бул файлды клиниканын флешкасынан же дискинен ачтыңызбы? «Папка тандоо» баскычын басып, ушул файлдын жанындагы сүрөт папкасын көрсөтүңүз — адатта ал DICOM деп аталат.", "Открыли этот файл с флешки или диска из клиники? Нажмите «Выбрать папку» и укажите папку со снимком рядом с этим файлом — обычно она называется DICOM.", "Opened this file from the clinic’s USB drive or disc? Click “Choose folder” and pick the scan folder next to this file — it is usually called DICOM."),
  'clinic.hello': e('Сүрөтүңүздү бул флешкага жазып берген клиника: {name}.', 'Ваш снимок записала на эту флешку клиника: {name}.', 'Your scan was saved on this drive by {name}.'),
  'c.docTitle': e("Клиникалар үчүн Тиш — бейтап сүрөтүн өзү ачат", "Тиш для клиник — снимок, который пациент откроет сам", "Tish for clinics — a scan patients can open themselves"),
  'c.nav.how': e("Кантип иштейт", "Как это работает", "How it works"),
  'c.nav.make': e("Клиника үчүн файл", "Файл для клиники", "File for your clinic"),
  'c.nav.leaflet': e("Эскертме", "Памятка", "Leaflet"),
  'c.cta': e("Файлды даярдоо", "Подготовить файл", "Prepare the file"),
  'c.title': e("Бейтап сүрөтүн өзү ачат — сиздин программаңызсыз", "Пациент откроет свой снимок сам — без вашей программы", "Patients open their scan themselves — no viewer program needed"),
  'c.lead': e("Флешкага сүрөттүн жанына Тиштин бир файлын жазыңыз. Ал каалаган компьютерде кадимки браузерде ачылат: орнотуусуз, интернетсиз, кыргызча, орусча же англисче.", "Запишите на флешку рядом со снимком один файл Тиш. Он откроется на любом компьютере в обычном браузере: без установки, без интернета, на кыргызском, русском или английском.", "Put one Tish file on the USB drive next to the scan. It opens on any computer in an ordinary browser: no installation, no internet, in Kyrgyz, Russian or English."),
  'c.seeDemo': e("Бейтап муну кантип көрөт", "Как это видит пациент", "What the patient sees"),
  'c.why1.t': e("Дисктеги программа көп учурда ачылбайт", "Программа с диска часто не запускается", "The program on the disc often won’t run"),
  'c.why1.p': e("Бейтаптын Mac’ы, телефону же программа орнотууга уруксаты жок жумушчу ноутбугу бар, антивирус .exe’ни бөгөттөйт, дисковод болсо көптөн бери жок. Тиш — браузердеги барак, ага мунун бири да керек эмес.", "У пациента Mac, телефон или рабочий ноутбук без прав на установку, антивирус блокирует .exe, а дисковода давно нет. Тиш — это страница в браузере, ей ничего этого не нужно.", "Patients have a Mac, a phone or a work laptop without install rights, antivirus blocks the .exe, and disc drives are long gone. Tish is a page in the browser and needs none of that."),
  'c.why2.t': e("Сүрөт интернетке кетпейт", "Снимок не уходит в интернет", "The scan never goes online"),
  'c.why2.p': e("Файл тармаксыз иштейт жана эч нерсе жөнөтө албайт: муну барактын өзү тыюу салат. Бейтаптын маалыматы анын компьютеринде калат.", "Файл работает без сети и физически не может ничего отправить: это запрещено самой страницей. Данные пациента остаются на его компьютере.", "The file works offline and physically cannot send anything: the page itself forbids it. Patient data stays on their computer."),
  'c.why3.t': e("Бейтап так суроолор менен келет", "Пациент приходит с конкретными вопросами", "Patients come with specific questions"),
  'c.why3.p': e("Ал тиштерди 3D форматында көрөт, эмне тынчсыздандырарын белгилейт жана FDI боюнча тиш номерлери бар отчётту алып келет. Кабыл алуудагы сүйлөшүү кыскарат жана түшүнүктүү болот.", "Он видит зубы в 3D, отмечает, что беспокоит, и приносит отчёт с номерами зубов по FDI. Разговор на приёме становится короче и понятнее.", "They see their teeth in 3D, mark what bothers them and bring a report with FDI tooth numbers. The appointment gets shorter and clearer."),
  'c.how.title': e("Кантип иштейт", "Как это работает", "How it works"),
  'c.how.s1t': e("Файлды бир жолу даярдаңыз", "Подготовьте файл один раз", "Prepare the file once"),
  'c.how.s1': e("Төмөндө клиниканын атын жазып, файлды жүктөп алыңыз. Ал бардык бейтаптарга ылайыктуу.", "Впишите ниже название клиники и скачайте файл. Он подходит для всех пациентов.", "Enter your clinic’s name below and download the file. It works for every patient."),
  'c.how.s2t': e("Аны сүрөттүн жанына жазыңыз", "Запишите его рядом со снимком", "Put it next to the scan"),
  'c.how.s2': e("Файлды ар бир флешкага же дискке сүрөт турган папкага көчүрүңүз. Өз программаңызды калтырсаңыз болот.", "Копируйте файл на каждую флешку или диск в ту же папку, где лежит снимок. Свою программу можно оставить.", "Copy the file to every USB drive or disc, into the same folder as the scan. You can keep your own viewer too."),
  'c.how.s3t': e("Бейтап файлды ачат", "Пациент открывает файл", "The patient opens the file"),
  'c.how.s3': e("Эки жолу басып, андан кийин «Папка тандоо» — сүрөт ачылды. Бул тууралуу кеңеш файлдын өзүндө жана эскертмеде бар.", "Двойной щелчок, затем «Выбрать папку» — и снимок открыт. Подсказка об этом есть в самом файле и в памятке.", "Double-click, then “Choose folder”, and the scan is open. The file itself and the leaflet both explain this."),
  'c.make.title': e("Клиникаңыздын аты жазылган файл", "Файл с названием вашей клиники", "A file with your clinic’s name"),
  'c.f.name': e("Клиниканын аты", "Название клиники", "Clinic name"),
  'c.f.namePh': e("Мисалы, «Ак-Тиш» стоматологиясы", "Например, стоматология «Ак-Тиш»", "For example, Ak-Tish Dental"),
  'c.f.contact': e("Телефон же сайт", "Телефон или сайт", "Phone or website"),
  'c.f.contactPh': e("+996 …", "+996 …", "+996 …"),
  'c.f.optional': e("милдеттүү эмес", "необязательно", "optional"),
  'c.f.logo': e("Логотип", "Логотип", "Logo"),
  'c.f.logoHint': e("PNG, JPG же SVG, 150 КБга чейин, милдеттүү эмес", "PNG, JPG или SVG до 150 КБ, необязательно", "PNG, JPG or SVG up to 150 KB, optional"),
  'c.f.logoPick': e("Файл тандоо", "Выбрать файл", "Choose file"),
  'c.f.logoClear': e("Логотипти алып салуу", "Убрать логотип", "Remove logo"),
  'c.f.download': e("Клиника үчүн файлды жүктөп алуу", "Скачать файл для клиники", "Download the clinic file"),
  'c.f.plain': e("Клиниканын атысыз жүктөп алуу", "Скачать без названия клиники", "Download without a clinic name"),
  'c.f.note': e("Файл түз эле браузериңизде түзүлөт, аты жана логотиби эч жакка жөнөтүлбөйт. Файл биздин сайтка көз каранды эмес жана сайт иштебей калса да иштей берет.", "Файл собирается прямо в вашем браузере, название и логотип никуда не отправляются. Файл не зависит от нашего сайта и продолжит работать, даже если сайт будет недоступен.", "The file is built right in your browser; the name and logo are not sent anywhere. It does not depend on our website and keeps working even if the site is down."),
  'c.preview': e("Бейтап файлды ушундай көрөт", "Так пациент увидит файл", "This is what the patient sees"),
  'c.fileName': e("Сүрөттү ачуу — Тиш", "Открыть снимок — Тиш", "Open your scan — Tish"),
  'c.err.name': e("Клиниканын атын жазыңыз — же «Клиниканын атысыз жүктөп алуу» баскычын басыңыз.", "Впишите название клиники — или нажмите «Скачать без названия клиники».", "Enter the clinic name, or choose “Download without a clinic name”."),
  'c.err.logoType': e("Логотип PNG, JPG, WebP же SVG болушу керек.", "Логотип должен быть в формате PNG, JPG, WebP или SVG.", "The logo must be PNG, JPG, WebP or SVG."),
  'c.err.logoSize': e("Логотип 150 КБдан чоң. Кичирээк сүрөттү тандаңыз.", "Логотип больше 150 КБ. Выберите изображение поменьше.", "The logo is larger than 150 KB. Choose a smaller image."),
  'c.err.load': e("Тиштин файлын жүктөө мүмкүн болгон жок. Баракты жаңыртып, кайра аракет кылыңыз.", "Не получилось загрузить файл Тиш. Обновите страницу и попробуйте ещё раз.", "Could not load the Tish file. Reload the page and try again."),
  'c.leaf.title': e("Флешка менен кошо конвертке эскертме", "Памятка в конверт к флешке", "A leaflet to go with the drive"),
  'c.leaf.p': e("Басып чыгарып, флешка менен кошо салыңыз: сүрөттү ачуунун үч кадамы. Эскертменин тили — сайтта тандалган тил.", "Распечатайте и вложите вместе с флешкой: три шага, чтобы открыть снимок. Язык памятки — тот, что выбран на сайте.", "Print it and put it in with the drive: three steps to open the scan. The leaflet uses the language selected on the site."),
  'c.leaf.print': e("Эскертмени басып чыгаруу", "Распечатать памятку", "Print the leaflet"),
  'c.leaf.h': e("Тиштериңиздин 3D-сүрөтү", "Ваш 3D-снимок зубов", "Your 3D dental scan"),
  'c.leaf.hClinic': e("Тиштериңиздин 3D-сүрөтү · {name}", "Ваш 3D-снимок зубов · {name}", "Your 3D dental scan · {name}"),
  'c.leaf.s1': e("Флешканы компьютерге сайып, аны ачыңыз.", "Вставьте флешку в компьютер и откройте её.", "Plug the drive into a computer and open it."),
  'c.leaf.s2': e("«{file}» файлын эки жолу басыңыз. Ал браузерде ачылат, интернет керек эмес.", "Дважды щёлкните по файлу «{file}». Он откроется в браузере, интернет не нужен.", "Double-click the file “{file}”. It opens in your browser; no internet needed."),
  'c.leaf.s3': e("«Папка тандоо» баскычын басып, ушул флешкадагы сүрөт папкасын тандаңыз.", "Нажмите «Выбрать папку» и выберите папку со снимком на этой флешке.", "Click “Choose folder” and pick the scan folder on this drive."),
  'c.leaf.tip': e("Тиштерди чычкан менен буруңуз, тишти басыңыз, эмне тынчсыздандырарын белгилеп, отчётту дарыгерге көрсөтүңүз.", "Поворачивайте зубы мышью, нажимайте на зуб, отмечайте, что беспокоит, и покажите отчёт врачу.", "Turn the teeth with the mouse, tap a tooth, mark what bothers you and show the report to your dentist."),
  'c.leaf.contact': e("Суроолор боюнча: {contact}", "Вопросы: {contact}", "Questions: {contact}"),
  'l.clinic.more': e("Клиникалар үчүн толугураак", "Подробнее для клиник", "More for clinics"),
  'auto.how': e("Тишти 3D-моделде басыңыз, андан кийин схемадан анын номерин басыңыз. Бир жаактагы эки тишти ушинтип көрсөтүңүз, мисалы 11 жана 21, — калгандарын Тиш өзү номерлейт.", "Нажмите на зуб на 3D-модели, затем на его номер на схеме. Покажите так два зуба одной челюсти, например 11 и 21, — остальные Тиш пронумерует сам.", "Click a tooth on the 3D model, then its number on the chart. Do this for two teeth in one jaw, for example 11 and 21, and Tish will number the rest."),
  'auto.done': e("Тиш тиштерди тыгыздык боюнча номерлеп чыкты, ошондуктан ката болушу мүмкүн. Номер туура эмеспи? Тишти тандап, «Башка номер» баскычын басыңыз.", "Тиш пронумеровал зубы по плотности, поэтому номера могут ошибаться. Номер неверный? Выберите зуб и нажмите «Другой номер».", "Tish numbered the teeth by density, so a number can be wrong. Wrong number? Select the tooth and click “Different number”."),
  'auto.upper': e("Үстүңкү жаак:", "Верхняя челюсть:", "Upper jaw:"),
  'auto.lower': e("Астыңкы жаак:", "Нижняя челюсть:", "Lower jaw:"),
  'auto.need': e("2 тиштен {n} көрсөтүлдү", "показано {n} из 2 зубов", "{n} of 2 teeth shown"),
  'auto.count': e("автоматтык түрдө {n} тиш номерленди", "пронумеровано автоматически: {n}", "{n} numbered automatically"),
  'auto.fail': e("тиш катарын табуу мүмкүн болгон жок, тиштерди өзүңүз белгилеңиз", "не удалось найти зубной ряд, отмечайте зубы вручную", "could not find the row of teeth; mark the teeth by hand"),
  'auto.off': e("Авто-номерлерди алып салуу", "Убрать авто-номера", "Remove automatic numbers"),
  'auto.on': e("Авто-номерлерди кайтаруу", "Вернуть авто-номера", "Bring back automatic numbers"),
  'auto.offText': e("Авто-номерлер алынып салынды. Өзүңүз белгилеген тиштер калды.", "Авто-номера убраны. Зубы, которые вы отметили сами, остались.", "Automatic numbers are removed. The teeth you marked yourself are kept."),
  'auto.toast': e("Тиш {n} тишти номерледи. Номерлерди текшериңиз.", "Тиш пронумеровал зубы: {n}. Проверьте номера.", "Tish numbered {n} teeth. Please check the numbers."),
  't3.auto': e("{name}. Номер автоматтык түрдө аныкталды — текшериңиз.", "{name}. Номер определён автоматически — проверьте его.", "{name}. The number was set automatically; please check it."),
  't3.renumber': e("Башка номер", "Другой номер", "Different number"),
  't3.renumberHint': e("Схемадан туура номерди басыңыз.", "Нажмите правильный номер на схеме зубов.", "Click the correct number on the tooth chart."),
  'pwa.installApp': e("Тишти тиркеме катары орнотуу", "Установить Тиш как приложение", "Install Tish as an app"),
  'pwa.why': e("— браузерсиз жана интернетсиз ачылат", "— будет открываться без браузера и без интернета", "— it will open without a browser and without internet"),
  'pwa.landing': e("Белги иш столунда же телефондун экранында пайда болот. Тиш интернетсиз ачылат, ал эми компьютерде сүрөт файлдарын эки жолу басуу менен ачат.", "Значок появится на рабочем столе или на экране телефона. Тиш будет открываться без интернета, а на компьютере — открывать файлы снимка двойным щелчком.", "An icon appears on your desktop or phone screen. Tish will open without internet, and on a computer it opens scan files with a double-click."),
  'pwa.ios': e("iPhone жана iPad’та: Safari’де «Бөлүшүү», андан кийин «Башкы экранга» баскычын басыңыз.", "На iPhone и iPad: в Safari нажмите «Поделиться», затем «На экран „Домой“».", "On iPhone and iPad: in Safari tap “Share”, then “Add to Home Screen”."),
  'teeth.absent': e("Сүрөттө бул тиштер жок: {list}.", "На снимке нет зубов: {list}.", "Not on the scan: {list}."),
  'teeth.absentWisdom': e("Алардын ичинен {list} — акыл тиштер, алар көп адамда болбойт.", "Из них {list} — зубы мудрости, у многих их нет.", "Of these, {list} are wisdom teeth; many people don’t have them."),
  'teeth.absentWisdom1': e("Алардын ичинен {list} — акыл тиш, ал көп адамда болбойт.", "Из них {list} — зуб мудрости, у многих его нет.", "Of these, {list} is a wisdom tooth; many people don’t have it."),
  'sample.title': e("Демо: чыныгы КЛКТ", "Демо: настоящий КЛКТ", "Demo: a real CBCT scan"),
  'sample.sub': e("ачык STS-3D-Tooth топтому, CC BY 4.0", "открытый набор STS-3D-Tooth, CC BY 4.0", "open STS-3D-Tooth dataset, CC BY 4.0"),
  'sample.credit': e("Демо-сүрөт: ачык STS-3D-Tooth топтому (Wang et al., Scientific Data, 2025), CC BY 4.0 лицензиясы. Тиш программасы аны кесип, кичирейтип, тиштерди автоматтык түрдө бөлүп, номерлеген. Топтомдо вокселдин чыныгы өлчөмү сакталган эмес, ошондуктан бул сүрөттөгү миллиметрлер болжолдуу.", "Демо-снимок: открытый набор STS-3D-Tooth (Wang et al., Scientific Data, 2025), лицензия CC BY 4.0. Тиш обрезал его, уменьшил и автоматически разделил и пронумеровал зубы. В наборе не сохранён настоящий размер вокселя, поэтому миллиметры на этом снимке примерные.", "Demo scan: the open STS-3D-Tooth dataset (Wang et al., Scientific Data, 2025), licensed CC BY 4.0. Tish cropped and downsized it and split and numbered the teeth automatically. The dataset does not keep the true voxel size, so millimetres on this scan are approximate."),
  '3d.mode': e('Режим', 'Режим', 'Mode'),
  '3d.teeth': e('Тиштер', 'Зубы', 'Teeth'),
  '3d.teethLead': e(
    'Тиштер толук көрүнөт, сөөк — айнектей: тамырлар жаакта кандай отурганы көрүнөт. 3D-дагы тишти басыңыз — кесилиштер ага өтөт.',
    'Зубы видны целиком, кость — как стекло: видно, как корни сидят в челюсти. Нажмите на зуб в 3D — срезы перейдут к нему.',
    'Teeth are solid and the bone is like glass, so you see how the roots sit in the jaw. Click a tooth in 3D and the slices jump to it.',
  ),
  '3d.seeLong': e("Ичин көрүү: тиштердин ичиндеги каналдар жана пломбалар көрүнөт", "Просвет: видны каналы и пломбы внутри зубов", "See-through: shows canals and fillings inside the teeth"),
  '3d.see': e('Ичин көрүү', 'Просвет', 'See-through'),
  '3d.glass': e("Тиштердин айланасындагы сөөк", "Кость вокруг зубов", "Bone around the teeth"),
  '3d.jawBoth': e("Бардык тиштер", "Все зубы", "All teeth"),
  '3d.jawUpper': e("Үстүңкү", "Верхние", "Upper"),
  '3d.jawLower': e("Астыңкы", "Нижние", "Lower"),
  '3d.toothThreshold': e('Тиштин босогосу', 'Порог зуба', 'Tooth threshold'),
  '3d.isolate': e("Өзүнчө көрсөтүү", "Показать отдельно", "Show on its own"),
  '3d.showAll': e("Бардык тиштерге кайтуу", "Вернуться ко всем зубам", "Back to all teeth"),
  '3d.note': e('Жазуу', 'Заметка', 'Note'),
  '3d.deselect': e("Тандоону жокко чыгаруу (Esc)", 'Снять выбор (Esc)', 'Clear selection (Esc)'),
  '3d.labels': e('Тиштердин номерлери', 'Номера зубов', 'Tooth numbers'),
  '3d.clickHint': e('Тишти басыңыз', 'Нажмите на зуб', 'Click a tooth'),
  '3d.picked': e('Тандалган тиш', 'Выбранный зуб', 'Selected tooth'),
  '3d.pickedSub': e('Кесилиштер ушул тишке өттү. Ар тараптан кароо үчүн сүйрөңүз.', 'Срезы перешли к этому зубу. Потяните, чтобы осмотреть со всех сторон.', 'The slices moved to this tooth. Drag to look from every side.'),
  '3d.pickedFdi': e('{name}. Кесилиштер ушул тишке өттү.', '{name}. Срезы перешли к этому зубу.', '{name}. The slices moved to this tooth.'),
  '3d.missed': e('Бул жерде тиш жок. Тиштин өзүн басыңыз.', 'Здесь нет зуба. Нажмите на сам зуб.', 'No tooth here. Click on the tooth itself.'),
  '3d.dvr': e('Көлөм', 'Объём', 'Volume'),
  '3d.iso': e('Бет', 'Поверхность', 'Surface'),
  '3d.mip': e('MIP', 'MIP', 'MIP'),
  'tf.bone': e('Сөөк', 'Кость', 'Bone'),
  'tf.teeth': e('Тиштер жана пломбалар', 'Зубы и пломбы', 'Teeth and fillings'),
  'tf.skin': e('Жумшак ткандар менен', 'С мягкими тканями', 'With soft tissue'),
  'tf.xray': e('Рентген', 'Рентген', 'X-ray'),
  '3d.threshold': e('Босого', 'Порог', 'Threshold'),
  '3d.goldHint': e('Металл алтын түс менен белгиленет: пломба, коронка, имплант, каналдагы материал.', 'Золотым подсвечивается металл: пломбы, коронки, импланты, материал в каналах.', 'Metal shows in gold: fillings, crowns, implants, root canal material.'),
  '3d.views': e('Көрүнүш', 'Вид', 'View'),
  '3d.front': e('Алдынан', 'Спереди', 'Front'),
  '3d.right': e("Оң жактан", 'Справа', 'Right'),
  '3d.left': e("Сол жактан", 'Слева', 'Left'),
  '3d.top': e('Үстүнөн', 'Сверху', 'Top'),
  '3d.bottom': e('Астынан', 'Снизу', 'Bottom'),
  '3d.clip': e('Көлөмдү кесүү', 'Обрезка объёма', 'Crop the volume'),
  '3d.clipFront': e('Алдынан', 'Спереди', 'Front'),
  '3d.clipBack': e('Артынан', 'Сзади', 'Back'),
  '3d.clipBottom': e('Астынан', 'Снизу', 'Bottom'),
  '3d.clipTop': e('Үстүнөн', 'Сверху', 'Top'),
  '3d.clipRight': e("Оң жактан", 'Справа', 'Right'),
  '3d.clipLeft': e("Сол жактан", 'Слева', 'Left'),
  '3d.clipReset': e('Кесүүнү жокко чыгаруу', 'Сбросить обрезку', 'Reset crop'),
  '3d.quality': e('Сапат', 'Качество', 'Quality'),
  '3d.autorotate': e('Айландыруу (G)', 'Вращение (G)', 'Auto-rotate (G)'),
  '3d.noWebgl': e('Бул браузер WebGL2ни колдобойт — 3D иштебейт. Кесилиштер иштейт.', 'Этот браузер не поддерживает WebGL2 — 3D недоступно. Срезы работают.', 'This browser has no WebGL2, so 3D is off. Slices still work.'),
  'q.lite': e('Жеңил', 'Лёгкое', 'Light'),
  'q.normal': e('Кадимки', 'Обычное', 'Normal'),
  'q.high': e('Жогорку', 'Высокое', 'High'),
  'q.hint': e('Жеңил — алсыз ноутбуктар үчүн. Жогорку — жакшы видеокарта керек.', 'Лёгкое — для слабых ноутбуков. Высокое — нужна хорошая видеокарта.', 'Light suits older laptops. High needs a good graphics card.'),

  // Панорама
  'pano.empty': e(
    'Аксиалдык кесилиште тиштердин дугасын белгилеңиз: оң жактан солго карай тиштерди бойлото басыңыз. Же дуганы автоматтык түрдө түзүңүз.',
    'Отметьте дугу зубов на аксиальном срезе: кликайте вдоль зубов от правой стороны к левой. Или постройте дугу автоматически.',
    'Mark the dental arch on the axial slice: click along the teeth from right to left. Or build the arch automatically.',
  ),
  'pano.auto': e('Дуганы автоматтык түзүү', 'Построить дугу автоматически', 'Build the arch automatically'),
  'pano.autoShort': e('Автодуга', 'Автодуга', 'Auto arch'),
  'pano.clear': e('Дуганы тазалоо', 'Сбросить дугу', 'Clear arch'),
  'pano.thickness': e('Катмардын калыңдыгы, мм', 'Толщина слоя, мм', 'Slab, mm'),
  'pano.cross': e('Туурасынан кесилиштер', 'Поперечные срезы', 'Cross-sections'),
  'pano.autoFail': e('Бул кесилиште дуга табылган жок. Тиштердин деңгээлине өтүп, кайра басыңыз.', 'На этом срезе дуга не нашлась. Перейдите на уровень зубов и нажмите ещё раз.', 'No arch on this slice. Move to the level of the teeth and try again.'),

  // Зубы
  'teeth.title': e('Тиштердин картасы', 'Карта зубов', 'Tooth chart'),
  'teeth.lead': e('Дарыгер эмне айтканын же ага суроону жазуу үчүн тишти басыңыз. Белгилер ушул браузерде гана сакталат.', 'Нажмите на зуб, чтобы записать, что сказал врач, или вопрос к нему. Заметки хранятся только в этом браузере.', 'Tap a tooth to note what your dentist said or a question for them. Notes stay in this browser only.'),
  'teeth.tooth': e('Тиш', 'Зуб', 'Tooth'),
  'teeth.right': e("пациенттин оң жагы", "правая сторона пациента", "patient’s right"),
  'teeth.left': e("пациенттин сол жагы", "левая сторона пациента", "patient’s left"),
  'teeth.placeholder': e('Мисалы: «Дарыгер канал дарылоо керек деди»', 'Например: «Врач сказал — лечить канал»', 'For example: “Dentist said it needs a root canal”'),
  'teeth.bind': e('Кайчылашка байлоо', 'Привязать к перекрестию', 'Pin to crosshair'),
  'teeth.go': e('Сүрөттөн көрсөтүү', 'Показать на снимке', 'Show on scan'),
  'teeth.delete': e("Жазууну өчүрүү", "Удалить заметку", "Delete note"),
  'teeth.bound': e("Тиш кайчылаш турган чекитке байланды", 'Зуб привязан к точке перекрестия', 'Tooth pinned to the crosshair point'),
  'teeth.noPos': e("Бул тиш сүрөткө байланган эмес. Кайчылашты тишке коюп, «Кайчылашка байлоо» баскычын басыңыз.", 'Зуб ещё не привязан к снимку. Наведите перекрестие на зуб и нажмите «Привязать».', 'This tooth isn’t pinned yet. Put the crosshair on it and press “Pin”.'),
  'ts.note': e("Жазуу", 'Заметка', 'Note'),
  'ts.question': e('Дарыгерге суроо', 'Вопрос врачу', 'Ask the dentist'),
  'ts.treated': e('Дарыланган', 'Лечили', 'Treated'),
  'ts.planned': e('Дарылоо күтүлүүдө', 'Предстоит лечение', 'Treatment planned'),
  'ts.pain': e("Ооруйт", 'Беспокоит', 'Bothers me'),
  'ts.missing': e('Тиш жок', 'Нет зуба', 'Missing'),
  'fdi.1': e('үстүңкү оң', 'верхний правый', 'upper right'),
  'fdi.2': e('үстүңкү сол', 'верхний левый', 'upper left'),
  'fdi.3': e('астыңкы сол', 'нижний левый', 'lower left'),
  'fdi.4': e('астыңкы оң', 'нижний правый', 'lower right'),
  'fdiN.1': e('борбордук күрөк тиш', 'центральный резец', 'central incisor'),
  'fdiN.2': e('капталдагы күрөк тиш', 'боковой резец', 'lateral incisor'),
  'fdiN.3': e("соёо тиш", 'клык', 'canine'),
  'fdiN.4': e('биринчи кичи азуу', 'первый премоляр', 'first premolar'),
  'fdiN.5': e('экинчи кичи азуу', 'второй премоляр', 'second premolar'),
  'fdiN.6': e('биринчи чоң азуу', 'первый моляр', 'first molar'),
  'fdiN.7': e('экинчи чоң азуу', 'второй моляр', 'second molar'),
  'fdiN.8': e('акыл тиш', 'зуб мудрости', 'wisdom tooth'),

  // Отчёт
  'report.title': e('Жаактын 3D сүрөтү: дарыгер үчүн белгилер', '3D-снимок челюсти: заметки для врача', '3D jaw scan: notes for the dentist'),
  'report.made': e('Тиш программасында даярдалды', 'Подготовлено в Тиш', 'Prepared in Tish on'),
  'report.questions': e('Дарыгерге суроолор', 'Вопросы к врачу', 'Questions for the dentist'),
  'report.chart': e('Тиштер боюнча белгилер', 'Заметки по зубам', 'Notes by tooth'),
  'report.noNotes': e('Белгилер жок.', 'Заметок нет.', 'No notes.'),
  'report.doctor': e('Дарыгердин жообу', 'Ответ врача', 'Dentist’s answer'),
  'report.includeName': e('Бейтаптын атын көрсөтүү', 'Указать имя пациента', 'Include patient name'),
  'report.close': e('Жабуу', 'Закрыть', 'Close'),
  'report.print': e('Басып чыгаруу же PDF', 'Печать или PDF', 'Print or save PDF'),
  'report.disclaimer': e(
    'Тиш — медициналык буюм эмес. Сүрөттөр жана өлчөөлөр маалымат үчүн гана; диагнозду жана дарылоону дарыгер аныктайт.',
    'Тиш — не медицинское изделие. Изображения и измерения даны для справки; диагноз и лечение определяет врач.',
    'Tish is not a medical device. Images and measurements are for reference; diagnosis and treatment are up to your dentist.',
  ),

  'disclaimer.short': e('Медициналык буюм эмес. Диагноз үчүн эмес.', 'Не медицинское изделие. Не для диагностики.', 'Not a medical device. Not for diagnosis.'),

  // Справка
  'help.title': e('Башкаруу', 'Управление', 'Controls'),
  'help.ok': e('Түшүнүктүү', 'Понятно', 'Got it'),
  'help.body': e(
    `<table class="keys"><tbody>
<tr><td><kbd>Сол баскыч</kbd></td><td>кайчылашты жылдыруу / тандалган курал</td></tr>
<tr><td><kbd>Дөңгөлөк</kbd></td><td>кесилиштерди барактоо (<kbd>Shift</kbd> — 5тен)</td></tr>
<tr><td><kbd>Оң баскыч</kbd></td><td>контраст: солго-оңго — туурасы, өйдө-ылдый — деңгээли</td></tr>
<tr><td><kbd>Ctrl</kbd> + дөңгөлөк</td><td>масштаб</td></tr>
<tr><td><kbd>Ортоңку</kbd> же <kbd>Shift</kbd> + сол</td><td>жылдыруу</td></tr>
<tr><td><kbd>↑</kbd> <kbd>↓</kbd></td><td>кесилиш</td></tr>
<tr><td><kbd>1</kbd>–<kbd>5</kbd></td><td>контраст пресеттери</td></tr>
<tr><td><kbd>V</kbd> <kbd>W</kbd> <kbd>H</kbd> <kbd>L</kbd> <kbd>A</kbd> <kbd>D</kbd></td><td>кайчылаш, контраст, жылдыруу, сызгыч, бурч, дуга</td></tr>
<tr><td><kbd>R</kbd> <kbd>I</kbd> <kbd>S</kbd> <kbd>G</kbd></td><td>калыбына келтирүү, инверсия, скриншот, 3D айландыруу</td></tr>
<tr><td>Эки жолу басуу</td><td>терезени чоңойтуу</td></tr>
</tbody></table>`,
    `<table class="keys"><tbody>
<tr><td><kbd>Левая кнопка</kbd></td><td>двигать перекрестие / выбранный инструмент</td></tr>
<tr><td><kbd>Колесо</kbd></td><td>листать срезы (<kbd>Shift</kbd> — по 5)</td></tr>
<tr><td><kbd>Правая кнопка</kbd></td><td>контраст: влево-вправо — ширина, вверх-вниз — уровень</td></tr>
<tr><td><kbd>Ctrl</kbd> + колесо</td><td>масштаб</td></tr>
<tr><td><kbd>Средняя</kbd> или <kbd>Shift</kbd> + левая</td><td>сдвиг</td></tr>
<tr><td><kbd>↑</kbd> <kbd>↓</kbd></td><td>срез</td></tr>
<tr><td><kbd>1</kbd>–<kbd>5</kbd></td><td>пресеты контраста</td></tr>
<tr><td><kbd>V</kbd> <kbd>W</kbd> <kbd>H</kbd> <kbd>L</kbd> <kbd>A</kbd> <kbd>D</kbd></td><td>перекрестие, контраст, сдвиг, линейка, угол, дуга</td></tr>
<tr><td><kbd>R</kbd> <kbd>I</kbd> <kbd>S</kbd> <kbd>G</kbd></td><td>сброс масштаба, инверсия, скриншот, вращение 3D</td></tr>
<tr><td>Двойной клик</td><td>развернуть окно</td></tr>
</tbody></table>`,
    `<table class="keys"><tbody>
<tr><td><kbd>Left button</kbd></td><td>move the crosshair / use the selected tool</td></tr>
<tr><td><kbd>Wheel</kbd></td><td>scroll through slices (<kbd>Shift</kbd> for 5)</td></tr>
<tr><td><kbd>Right button</kbd></td><td>contrast: left-right is width, up-down is level</td></tr>
<tr><td><kbd>Ctrl</kbd> + wheel</td><td>zoom</td></tr>
<tr><td><kbd>Middle</kbd> or <kbd>Shift</kbd> + left</td><td>pan</td></tr>
<tr><td><kbd>↑</kbd> <kbd>↓</kbd></td><td>slice</td></tr>
<tr><td><kbd>1</kbd>–<kbd>5</kbd></td><td>contrast presets</td></tr>
<tr><td><kbd>V</kbd> <kbd>W</kbd> <kbd>H</kbd> <kbd>L</kbd> <kbd>A</kbd> <kbd>D</kbd></td><td>crosshair, contrast, pan, ruler, angle, arch</td></tr>
<tr><td><kbd>R</kbd> <kbd>I</kbd> <kbd>S</kbd> <kbd>G</kbd></td><td>reset zoom, invert, screenshot, rotate 3D</td></tr>
<tr><td>Double-click</td><td>expand a view</td></tr>
</tbody></table>`,
  ),

  // Гид
  'guide.body': e(
    `<h3>Сүрөттү кантип окуу керек</h3>
<p><b>Ачык түс — тыгыз.</b> Тиш эмалы жана металл (пломба, имплант) эң жаркыраган, сөөк — ачык, жумшак ткандар — боз, аба — кара.</p>
<p><b>Үч кесилиш — үч багыт.</b> <i class="dot dot-axial"></i>Аксиалдык — үстүнөн караганда, <i class="dot dot-coronal"></i>корональдык — алдынан, <i class="dot dot-sagittal"></i>сагиталдык — капталынан. Түстүү сызыктар калган эки кесилиш кайдан өтөрүн көрсөтөт.</p>
<h3>Сүрөттөн эмнени табууга болот</h3>
<ul>
<li>Тиштин тамырлары жана ичиндеги каналдар.</li>
<li>Астыңкы жаак нервинин каналы — астыңкы жаактын ичиндеги кара түтүкчө.</li>
<li>Үстүңкү жаактын көңдөйлөрү — үстүңкү тиштердин үстүндөгү кара боштуктар.</li>
<li>Дарыланган каналдардагы материал — абдан жаркыраган сызыктар.</li>
</ul>
<h3>Маанилүү</h3>
<p>Бир нерсе байкасаңыз — «Тиштер» өтмөгүнө белги калтырып, дарыгерден сураңыз. Тиш диагноз койбойт.</p>`,
    `<h3>Как читать снимок</h3>
<p><b>Светлое — плотное.</b> Эмаль и металл (пломбы, импланты) самые яркие, кость светлая, мягкие ткани серые, воздух чёрный.</p>
<p><b>Три среза — три направления.</b> <i class="dot dot-axial"></i>Аксиальный — взгляд сверху, <i class="dot dot-coronal"></i>корональный — спереди, <i class="dot dot-sagittal"></i>сагиттальный — сбоку. Цветные линии показывают, где проходят два других среза.</p>
<h3>Что можно найти на снимке</h3>
<ul>
<li>Корни зубов и каналы внутри них.</li>
<li>Канал нижнечелюстного нерва — тёмная трубочка внутри нижней челюсти.</li>
<li>Верхнечелюстные пазухи — тёмные полости над верхними зубами.</li>
<li>Материал в пролеченных каналах — очень яркие тонкие линии.</li>
</ul>
<h3>Важно</h3>
<p>Заметили что-то — оставьте заметку на вкладке «Зубы» и спросите врача. Тиш не ставит диагнозы.</p>`,
    `<h3>How to read the scan</h3>
<p><b>Bright means dense.</b> Enamel and metal (fillings, implants) are brightest, bone is light, soft tissue is grey, air is black.</p>
<p><b>Three slices, three directions.</b> <i class="dot dot-axial"></i>Axial looks from above, <i class="dot dot-coronal"></i>coronal from the front, <i class="dot dot-sagittal"></i>sagittal from the side. The coloured lines show where the other two slices pass.</p>
<h3>What you can find</h3>
<ul>
<li>Tooth roots and the canals inside them.</li>
<li>The mandibular nerve canal: a dark tube inside the lower jaw.</li>
<li>The maxillary sinuses: dark cavities above the upper teeth.</li>
<li>Root canal filling: very bright thin lines.</li>
</ul>
<h3>Important</h3>
<p>Noticed something? Leave a note on the Teeth tab and ask your dentist. Tish does not diagnose.</p>`,
  ),

  // ---------------- Лендинг ----------------
  'l.docTitle': e('Тиш — жаактын 3D сүрөтүн браузерде ачыңыз', 'Тиш — откройте 3D-снимок челюсти в браузере', 'Tish — open your 3D jaw scan in the browser'),
  'l.nav.how': e('Кантип ачуу', 'Как открыть', 'How to open'),
  'l.nav.features': e('Мүмкүнчүлүктөр', 'Возможности', 'Features'),
  'l.nav.privacy': e('Купуялык', 'Приватность', 'Privacy'),
  'l.nav.clinics': e('Клиникаларга', 'Клиникам', 'For clinics'),
  'l.nav.faq': e('Суроолор', 'Вопросы', 'FAQ'),
  'l.cta.open': e('Сүрөттү ачуу', 'Открыть снимок', 'Open my scan'),
  'l.cta.demo': e('Демону көрүү', 'Посмотреть демо', 'Try the demo'),
  'l.hero.title': e('Жаагыңыздын 3D сүрөтүн өзүңүз ачыңыз', 'Откройте свой 3D-снимок челюсти сами', 'Open your own 3D jaw scan'),
  'l.hero.lead': e(
    'Клиника жүздөгөн түшүнүксүз файлы бар диск берип, «атайын программа керек» дедиби? Папканы Тишке сүйрөп келиңиз: кесилиштер, 3D жана панорама бир нече секундда ачылат. Орнотуусуз жана интернетсиз.',
    'Клиника дала диск с сотнями непонятных файлов и сказала, что нужна специальная программа? Перетащите папку в Тиш: срезы, 3D и панорама откроются за секунды. Без установки и без интернета.',
    'Did the clinic give you a disc with hundreds of strange files and say you need special software? Drop the folder into Tish: slices, 3D and a panorama open in seconds. No install, no internet.',
  ),
  'l.hero.note': e("Демо — ачык илимий STS-3D-Tooth топтомундагы чыныгы КЛКТ (CC BY 4.0).", "Демо — настоящий КЛКТ из открытого научного набора STS-3D-Tooth (CC BY 4.0).", "The demo is a real CBCT scan from the open STS-3D-Tooth research dataset (CC BY 4.0)."),
  'l.hero.loading': e("Сүрөт жүктөлүүдө…", "Загружаю снимок…", "Loading the scan…"),
  'l.film.axial': e('Аксиалдык', 'Аксиальный', 'Axial'),
  'l.film.coronal': e('Корональдык', 'Корональный', 'Coronal'),
  'l.film.sagittal': e('Сагиталдык', 'Сагиттальный', 'Sagittal'),
  'l.film.drag': e('Айландыруу үчүн тартыңыз', 'Потяните, чтобы повернуть', 'Drag to rotate'),

  'l.story.title': e('Баары бир посттон башталган', 'Всё началось с одного поста', 'It started with one post'),
  'l.story.p1': e(
    '2026-жылдын жайында Паоло Россон канал дарылоонун алдында жаагынын 3D сүрөтүн тарткан. Тиш дарыгери 800 DICOM файлын атайын программасыз ачуу мүмкүн эмес экенин айткан. Паоло Claude Code’дон көрүүчү программа жазып берүүнү суранган, жана анын айтымында, бир нече суроодон кийин анын программасы сүрөттү дарыгердин экранындагыдан да жакшы көрсөткөн.',
    'Летом 2026 года Паоло Россон перед лечением каналов сделал 3D-снимок челюсти. Стоматолог сказал, что 800 файлов DICOM без специальной программы не открыть. Паоло попросил Claude Code написать просмотрщик и, по его словам, через пару запросов получил программу, которая показывала снимок лучше, чем экран врача.',
    'In the summer of 2026, Paolo Rosson had a 3D scan of his jaw before a root canal. His dentist said the 800 DICOM files couldn’t be opened without special software. Paolo asked Claude Code to write a viewer and, in his words, a couple of prompts later he had one that looked better than the screen in the dentist’s office.',
  ),
  'l.story.p2': e(
    'Биз ушундай куралды Кыргызстан үчүн жасадык: кыргыз, орус жана англис тилдеринде, панорама, тиштердин картасы жана дарыгер үчүн отчёт менен. Бишкекте да, Ошто да, интернет начар жерде да иштейт.',
    'Мы сделали такой инструмент для Кыргызстана: на кыргызском, русском и английском, с панорамой, картой зубов и отчётом для врача. Он работает и в Бишкеке, и в Оше, и там, где интернет слабый.',
    'We built the same kind of tool for Kyrgyzstan: in Kyrgyz, Russian and English, with a panorama, a tooth chart and a report for your dentist. It works in Bishkek, in Osh, and wherever the internet is weak.',
  ),
  'l.story.quote': e('«Канал дарылоонун алдында жаагымдын 3D рентгенин тартышты. Чийки маалыматты ача албайсың, атайын программа керек дешти. 800 DICOM файл».', '«Перед лечением каналов мне сделали 3D-рентген челюсти и сказали, что сырые данные я не открою — нужен специальный софт. Это 800 файлов DICOM».', '“Dentist did a 3D X-ray of my jaw before a root canal and said I wouldn’t be able to open the raw data, it needs specialized software. It’s 800 DICOM files.”'),
  'l.story.cite': e('Паоло Россон, X’теги пост (котормо)', 'Паоло Россон, пост в X (перевод)', 'Paolo Rosson, post on X'),
  'l.story.aside': e('Тиш — көз карандысыз долбоор, посттун автору менен байланышы жок.', 'Тиш — независимый проект, не связан с автором поста.', 'Tish is an independent project, not affiliated with the author of the post.'),

  'l.feat.title': e('Сүрөт менен эмне кылса болот', 'Что можно делать со снимком', 'What you can do with your scan'),
  'l.feat.see': e('Көрүү', 'Смотреть', 'See'),
  'l.feat.see1': e('Кайчылаш менен байланышкан үч кесилиш', 'Три среза, связанных перекрестием', 'Three slices linked by a crosshair'),
  'l.feat.see2': e('3D тиштер: сөөк айнектей, тамырлар, каналдар жана пломбалар көрүнөт', 'Зубы в 3D: кость как стекло, видны корни, каналы и пломбы', 'Teeth in 3D: glass-like bone, with roots, canals and fillings in view'),
  'l.feat.see4': e('Тишти басыңыз — аны өзүнчө көрүңүз', 'Нажмите на зуб — рассмотрите его отдельно', 'Click a tooth to look at it on its own'),
  'l.feat.see3': e('Тиш дугасы боюнча панорама жана туурасынан кесилиштер', 'Панорама по дуге зубов и поперечные срезы', 'Panorama along the dental arch, with cross-sections'),
  'l.feat.measure': e('Өлчөө', 'Измерять', 'Measure'),
  'l.feat.m1': e('Чыныгы миллиметрдеги аралык', 'Расстояния в настоящих миллиметрах', 'Distances in real millimetres'),
  'l.feat.m2': e('Бурчтар жана ар бир чекиттин тыгыздыгы', 'Углы и плотность в любой точке', 'Angles and density at any point'),
  'l.feat.m3': e('Металл алтын түс менен белгиленет: пломба, коронка, имплант', 'Металл подсвечен золотым: пломбы, коронки, импланты', 'Metal highlighted in gold: fillings, crowns, implants'),
  'l.feat.understand': e('Түшүнүү', 'Понимать', 'Understand'),
  'l.feat.u1': e('Сүрөттү окуу боюнча жөнөкөй колдонмо', 'Простой гид по чтению снимка', 'A plain-language guide to reading the scan'),
  'l.feat.u2': e('Белгилери жана дарыгерге суроолору бар тиштердин картасы', 'Карта зубов с заметками и вопросами к врачу', 'A tooth chart with notes and questions for your dentist'),
  'l.feat.u3': e('Кыргызча, орусча, англисче', 'Кыргызский, русский, английский', 'Kyrgyz, Russian and English'),
  'l.feat.share': e('Бөлүшүү', 'Делиться', 'Share'),
  'l.feat.s1': e('Дарыгер үчүн отчёт: сүрөттөр, өлчөөлөр, суроолор', 'Отчёт для врача: снимки, измерения, вопросы', 'A report for your dentist: images, measurements, questions'),
  'l.feat.s2': e('Басып чыгаруу же PDF — ошол эле браузерде', 'Печать или PDF прямо из браузера', 'Print or save as PDF right from the browser'),
  'l.feat.s3': e('Скриншоттордо бейтаптын аты жок', 'Скриншоты без имени пациента', 'Screenshots without the patient’s name'),

  'l.how.title': e('Клиниканын дискин кантип ачуу керек', 'Как открыть диск из клиники', 'How to open the clinic’s disc'),
  'l.how.1t': e('Компьютерге көчүрүңүз', 'Скопируйте на компьютер', 'Copy it to your computer'),
  'l.how.1': e('Дискти же флешканы салып, ичиндегисин толугу менен көчүрүңүз. Дисктен 800 файл абдан жай окулат.', 'Вставьте диск или флешку и скопируйте всё содержимое. С диска 800 файлов читаются очень долго.', 'Insert the disc or USB stick and copy everything. Reading 800 files straight off a disc is very slow.'),
  'l.how.2t': e('Тишти ачыңыз', 'Откройте Тиш', 'Open Tish'),
  'l.how.2': e('Ушул сайттан же жүктөлүп алынган офлайн-файлдан. Орнотуунун кереги жок.', 'С этого сайта или из скачанного офлайн-файла. Устанавливать ничего не нужно.', 'From this site or from the downloaded offline file. Nothing to install.'),
  'l.how.3t': e('Папканы сүйрөп келиңиз', 'Перетащите папку', 'Drop the folder'),
  'l.how.3': e('Бүт папканы. Тиш сүрөттү өзү табат, ал эми .exe программаларын жана ашыкча файлдарды өткөрүп жиберет.', 'Всю папку целиком. Тиш сам найдёт снимок и пропустит программы .exe и лишние файлы.', 'The whole folder. Tish finds the scan and skips .exe programs and other files.'),

  'l.priv.title': e('Сүрөт компьютериңизден чыкпайт', 'Снимок не покидает ваш компьютер', 'Your scan never leaves your computer'),
  'l.priv.p1': e(
    'Тиш браузердин ичинде иштейт. Файлдар дискиңизден окулат жана эч жакка жөнөтүлбөйт: баракта аларды жүктөй турган сервер жок, ал эми коопсуздук эрежеси тармакка суроо жиберүүгө тыюу салат.',
    'Тиш работает внутри браузера. Файлы читаются с вашего диска и никуда не отправляются: у страницы нет сервера, куда их загрузить, а правило безопасности запрещает ей любые сетевые запросы.',
    'Tish runs inside your browser. Files are read from your disk and sent nowhere: there is no server to upload to, and a security rule blocks the page from making any network requests.',
  ),
  'l.priv.p2': e(
    'Офлайн-версия — бир HTML файл. Аны флешкага салып, интернетсиз ачса болот: Нарында да, Тоо-Ашуу ашуусунда да.',
    'Офлайн-версия — один HTML-файл. Его можно положить на флешку и открыть без интернета: хоть в Нарыне, хоть на перевале Тоо-Ашуу.',
    'The offline version is a single HTML file. Put it on a USB stick and open it with no internet: in Naryn or up on the Too-Ashuu pass.',
  ),
  'l.priv.download': e('Офлайн-версияны жүктөп алуу', 'Скачать офлайн-версию', 'Download the offline version'),
  'l.priv.check': e('Текшерүү оңой: интернетти өчүрүп, сүрөттү ачыңыз.', 'Проверить просто: выключите интернет и откройте снимок.', 'Easy to check: turn off the internet and open your scan.'),

  'l.clinic.title': e('Тишти бейтаптын дискине сүрөт менен кошо салыңыз', 'Кладите Тиш на диск пациента вместе со снимком', 'Put Tish on the patient’s disc next to the scan'),
  'l.clinic.p': e(
    'Бейтаптар «муну кантип ачам» деп чалбай калышат. Офлайн-версияны жүктөп алып, DICOM папкасынын жанына жазыңыз. Ал Windows, macOS жана Linux’та, Chrome, Edge же Firefox’то ачылат.',
    'Пациенты перестанут звонить с вопросом «как это открыть». Скачайте офлайн-версию и записывайте рядом с папкой DICOM. Она открывается на Windows, macOS и Linux в Chrome, Edge или Firefox.',
    'Patients stop calling to ask how to open it. Download the offline version and write it next to the DICOM folder. It opens on Windows, macOS and Linux in Chrome, Edge or Firefox.',
  ),

  'l.faq.title': e('Суроолор', 'Вопросы', 'Questions'),
  'l.faq.q1': e('Тиш дарыгердин ордун басабы?', 'Тиш заменяет врача?', 'Does Tish replace a dentist?'),
  'l.faq.a1': e('Жок. Тиш сүрөттү көрүүгө жана суроолорду даярдоого жардам берет. Диагнозду дарыгер коёт.', 'Нет. Тиш помогает посмотреть снимок и подготовить вопросы. Диагноз ставит врач.', 'No. Tish helps you look at the scan and prepare questions. Your dentist makes the diagnosis.'),
  'l.faq.q2': e('Кандай файлдар туура келет?', 'Какие файлы подходят?', 'Which files work?'),
  'l.faq.a2': e('КЛКТ жана КТ DICOM файлдары: жүздөгөн кесилиши бар папка же бир көп кадрлуу файл. Кысылбаган жана RLE форматтары колдоого алынат; JPEG 2000 кийинки версияда болот.', 'DICOM с КЛКТ и КТ: папка с сотнями срезов или один многокадровый файл. Поддерживаются несжатые файлы и RLE; JPEG 2000 — в следующей версии.', 'DICOM from CBCT and CT: a folder of hundreds of slices or one multi-frame file. Uncompressed and RLE files work; JPEG 2000 is next.'),
  'l.faq.q3': e('Маалыматым бир жакка жөнөтүлөбү?', 'Мои данные куда-то отправляются?', 'Is my data sent anywhere?'),
  'l.faq.a3': e('Жок. Баары браузериңизде иштейт. Тиштер боюнча белгилер да ушул компьютерде гана сакталат.', 'Нет. Всё работает в вашем браузере. Заметки по зубам тоже хранятся только на этом компьютере.', 'No. Everything runs in your browser. Tooth notes are stored on this computer only.'),
  'l.faq.q4': e('Телефондо иштейби?', 'Работает на телефоне?', 'Does it work on a phone?'),
  'l.faq.a4': e('Демо ачылат, бирок чыныгы сүрөт жүздөгөн мегабайтты ээлейт. Компьютер же планшет ыңгайлуураак.', 'Демо откроется, но настоящий снимок занимает сотни мегабайт. Удобнее на компьютере или планшете.', 'The demo opens, but a real scan takes hundreds of megabytes. A computer or tablet works better.'),
  'l.faq.q5': e('Эмне үчүн «Тиш»?', 'Почему «Тиш»?', 'Why “Tish”?'),
  'l.faq.a5': e('«Тиш» кыргызча — тиш. Логотип — түндүк: боз үйдүн чокусу, Кыргызстандын желегинде бар. Анын сызыктары кесилиштердин кайчылашына окшош.', '«Тиш» по-кыргызски — зуб. Логотип — тюндюк, купол юрты с флага Кыргызстана: его перекрещённые линии похожи на перекрестие срезов.', '“Tish” is Kyrgyz for “tooth”. The logo is the tunduk, the yurt crown from Kyrgyzstan’s flag: its crossed lines look like a slice crosshair.'),

  'l.foot.sample': e("Ушул беттеги жана көрүүчү программадагы демо-сүрөт — ачык STS-3D-Tooth топтомунан (Wang et al., Scientific Data, 2025), CC BY 4.0 лицензиясы.", "Демо-снимок на этой странице и в просмотрщике — из открытого набора STS-3D-Tooth (Wang et al., Scientific Data, 2025), лицензия CC BY 4.0.", "The demo scan on this page and in the viewer comes from the open STS-3D-Tooth dataset (Wang et al., Scientific Data, 2025), licensed CC BY 4.0."),
  'l.foot.disclaimer': e(
    'Тиш — медициналык буюм эмес. Диагноз коюу жана дарылоону пландаштыруу үчүн колдонулбайт.',
    'Тиш — не медицинское изделие. Не для диагностики и планирования лечения.',
    'Tish is not a medical device. Not for diagnosis or treatment planning.',
  ),
  'l.foot.made': e('Кыргызстанда жасалган', 'Сделано в Кыргызстане', 'Made in Kyrgyzstan'),
  'l.foot.ky': e('Кыргызча котормо эне тилинде сүйлөгөн адамдын текшерүүсүн күтүп жатат.', 'Кыргызский перевод ждёт вычитки носителем языка.', 'The Kyrgyz translation is awaiting review by a native speaker.'),
};
