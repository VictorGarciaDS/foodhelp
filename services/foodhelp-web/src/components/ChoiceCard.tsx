import { thumbnailUrl } from '../utils/images';

type ChoiceCardProps = {
  selected: boolean;
  label: string;
  imageUrl?: string | null;
  placeholder?: string;
  onSelect: () => void;
};

export function ChoiceCard({ selected, label, imageUrl, placeholder, onSelect }: ChoiceCardProps) {
  return (
    <button type="button" role="radio" aria-checked={selected} className={`choice-card ${selected ? 'choice-card-selected' : ''}`} onClick={onSelect}>
      {imageUrl
        ? <img src={thumbnailUrl(imageUrl)} alt="" width={64} height={64} loading="lazy" decoding="async" />
        : <span className="choice-card-placeholder" aria-hidden="true">{placeholder ?? label.charAt(0)}</span>}
      <span className="choice-card-name">{label}</span>
    </button>
  );
}
