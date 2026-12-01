import React from 'react';
import { PainelAutoavaliacaoGrupos } from '../../components/PainelAutoavaliacaoGrupos';

export const AutoavaliacaoGruposAdminView: React.FC = () => (
  <PainelAutoavaliacaoGrupos
    permitirExportar
    titulo="Autoavaliação dos Grupos"
    descricao="Quem já avaliou a desenvoltura dos colegas de grupo, em toda a instituição. Segmentado por curso, turma e grupo."
  />
);
