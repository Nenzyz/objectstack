/**
 * Ukrainian (uk) — the lazy `timesheet` namespace's catalogue.
 *
 * ⛔ Keep the declaration `const uk = { … }` and `export default uk`:
 * the i18n gates under `ui/scripts/` read this file by AST under that name.
 */
const uk = {
  timesheet: {
    missingBindingTitle: 'Потрібне налаштування табеля',
    missingBindingMessage: 'Оголосіть timesheet.rowFields, timesheet.dateField і timesheet.valueField у цьому поданні.',
    previousWeek: 'Попередній тиждень',
    thisWeek: 'Цей тиждень',
    nextWeek: 'Наступний тиждень',
    total: 'Разом',
    addRow: 'Додати рядок',
    addRowConfirm: 'Додати',
    cancel: 'Скасувати',
    noRows: 'Записів за цей тиждень немає. Додайте рядок, щоб почати.',
    multipleRecords: 'У цьому дні кілька записів. Відредагуйте їх у списку.',
    invalidNumber: 'Введіть число',
    saveFailed: 'Не збережено: {{message}}',
    notAllowed: 'У вас немає дозволу на внесення цієї зміни.',
    loadFailed: 'Не вдалося завантажити цей тиждень.',
    rowIncomplete: 'Спочатку заповніть усі поля рядка.',
    cellLabel: '{{row}}, {{day}}',
    rowTotalLabel: '{{row}} разом',
    dayTotalLabel: '{{day}} разом',
  },
};

export default uk;
