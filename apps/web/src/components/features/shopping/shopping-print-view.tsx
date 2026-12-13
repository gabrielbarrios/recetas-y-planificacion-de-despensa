import './shopping-print.css';
import { generatedText, planDatesText, type ShoppingSection } from './shopping-text';

export interface ShoppingPrintViewProps {
  planName: string;
  startDate: string;
  endDate: string;
  sections: readonly ShoppingSection[];
  /** Local date of the print, `YYYY-MM-DD`. */
  generatedOn: string;
}

/**
 * The list as it goes to paper (DESIGN_SYSTEM §6.5): plan name, dates and,
 * store by store, an empty box, the amount, the unit and the ingredient.
 * Hidden on screen and from assistive technology (`hidden`); the print style
 * sheet shows it and hides everything else. Recipes of origin are plain text.
 */
export function ShoppingPrintView({
  planName,
  startDate,
  endDate,
  sections,
  generatedOn,
}: ShoppingPrintViewProps) {
  return (
    <div data-shopping-print="" hidden>
      <p className="shopping-print__title">{planName}</p>
      <p className="shopping-print__dates">
        Lista de compras · {planDatesText(startDate, endDate)}
      </p>
      <div className="shopping-print__body">
        {sections.length === 0 ? <p>Este plan no tiene ingredientes que comprar.</p> : null}
        {sections.map((section) => (
          <div key={section.key} className="shopping-print__group">
            <p className="shopping-print__store">{section.title}</p>
            <ul className="shopping-print__list">
              {section.rows.map((row) => (
                <li key={row.uid} className="shopping-print__item">
                  <span className="shopping-print__box" />
                  <span>
                    <span className="shopping-print__amount">{row.text.amount}</span>{' '}
                    {row.text.ingredient}
                    {row.recipeNames.length > 0 ? (
                      <span className="shopping-print__origin">
                        Para: {row.recipeNames.join(', ')}
                      </span>
                    ) : null}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
      <p className="shopping-print__footer">{generatedText(generatedOn)}</p>
    </div>
  );
}
