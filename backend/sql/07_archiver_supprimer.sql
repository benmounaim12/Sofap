-- Fournisseurs archivables (comme les clients, les articles et les comptes) : un fournisseur qui a déjà des factures
-- n'est jamais supprimé, il est archivé (masqué des choix) et peut être réactivé.
ALTER TABLE fournisseurs ADD COLUMN IF NOT EXISTS actif boolean NOT NULL DEFAULT true;
