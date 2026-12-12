import { Modal } from "../../components/Modal";
import btn from "../../components/Button.module.css";

type Props = {
  name: string;
  onSave: () => void;
  onDiscard: () => void;
  onCancel: () => void;
};

export function ConfirmCloseDialog({ name, onSave, onDiscard, onCancel }: Props): JSX.Element {
  return (
    <Modal
      title="Unsaved changes"
      onClose={onCancel}
      footer={
        <>
          <button type="button" className={btn.button} onClick={onCancel}>
            Cancel
          </button>
          <button type="button" className={`${btn.button} ${btn.danger}`} onClick={onDiscard}>
            Don't save
          </button>
          <button
            type="button"
            className={`${btn.button} ${btn.primary}`}
            onClick={onSave}
            autoFocus
          >
            Save
          </button>
        </>
      }
    >
      <p style={{ margin: 0 }}>
        <strong>{name}</strong> has changes that haven't been saved. Save them before closing?
      </p>
    </Modal>
  );
}
