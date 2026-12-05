/* 设置页复用面板下拉；保留原 select 的配置读写与 change 事件。
   enhance 可重复调用：模型选项随接口地址变化，重建时沿用同一个占位容器。 */
import '../content/homework/dropdown.js';

const selectValue = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value');

function showChoices(select) {
  const group = document.createElement('div');
  group.className = 'settings-choices';
  group.setAttribute('role', 'radiogroup');
  group.setAttribute('aria-labelledby', select.getAttribute('aria-labelledby'));
  const description = select.getAttribute('aria-describedby');
  if (description) group.setAttribute('aria-describedby', description);

  const radios = [...select.options].map((option) => {
    const label = document.createElement('label');
    const input = document.createElement('input');
    input.type = 'radio';
    input.name = select.id + '-choice';
    input.id = select.id + '-' + option.value;
    input.value = option.value;
    input.checked = option.selected;
    input.addEventListener('change', () => {
      select.value = input.value;
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    label.append(input, option.textContent);
    group.append(label);
    return input;
  });
  Object.defineProperty(select, 'value', {
    get() { return selectValue.get.call(this); },
    set(next) {
      selectValue.set.call(this, next);
      const current = selectValue.get.call(this);
      for (const input of radios) input.checked = input.value === current;
    },
  });
  select.after(group);
  select.hidden = true;
}

function enhance(select) {
  const items = [...select.options].map(option => ({ id: option.value, label: option.textContent }));
  if (select._dd) {
    select._dd.setItems(items);
    select._dd.value = select.value;
    select._ddSync();
    return select._dd;
  }
  const slot = document.createElement('div');
  slot.className = 'dd settings-select';
  select.after(slot);
  select.hidden = true;
  select._dd = HW.Dropdown.create({
    into: slot,
    items,
    value: select.value,
    onChange: value => {
      select.value = value;
      select.dispatchEvent(new Event('change', { bubbles: true }));
    },
  });
  const trigger = slot.querySelector('button');
  trigger.id = select.id + '-trigger';
  const description = select.getAttribute('aria-describedby');
  if (description) trigger.setAttribute('aria-describedby', description);
  const label = document.querySelector(`label[for="${select.id}"]`);
  if (label) label.htmlFor = trigger.id;
  const syncDisabled = () => {
    const disabled = select.matches(':disabled') || !select.options.length;
    if (trigger.disabled !== disabled) trigger.disabled = disabled;
    if (disabled) select._dd.close();
  };
  select._ddSync = syncDisabled;
  Object.defineProperty(select, 'value', {
    get() { return selectValue.get.call(this); },
    set(next) { selectValue.set.call(this, next); select._dd.value = selectValue.get.call(this); },
  });
  new MutationObserver(syncDisabled).observe(select.closest('form') || select.parentElement, {
    attributes: true, subtree: true, attributeFilter: ['disabled'],
  });
  syncDisabled();
  return select._dd;
}

HW.SettingsControls = { enhance };
for (const select of document.querySelectorAll('select')) {
  if (select.hasAttribute('data-choices')) showChoices(select);
  else enhance(select);
}
