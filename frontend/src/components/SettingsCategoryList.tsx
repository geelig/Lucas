import { categories, type Category } from './SettingsPanels';

interface SettingsCategoryListProps {
  categories: typeof categories;
  category: Category;
  onSelect: (category: Category) => void;
}

/** Left-hand navigation of the settings dialog. */
export function SettingsCategoryList({ categories, category, onSelect }: SettingsCategoryListProps) {
  return <nav className="lucasterm-settings-nav" aria-label="设置分类">
    <div className="lucasterm-settings-nav-heading">设置</div>
    {categories.map(({ id, label, detail, icon: Icon }) => <button
      type="button"
      key={id}
      className={`lucasterm-settings-category ${category === id ? 'selected' : ''}`}
      aria-current={category === id ? 'page' : undefined}
      onClick={() => onSelect(id)}
    >
      <span className={`lucasterm-settings-category-icon tone-${id}`}><Icon size={17} /></span>
      <span><strong>{label}</strong><small>{detail}</small></span>
    </button>)}
  </nav>;
}
