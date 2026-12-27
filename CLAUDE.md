# CLAUDE.md

## ブランチとPRの運用

- 作業時は必ずブランチを作り、mainで直接作業しないこと。
- 全てのPRを1つにまとめること。
- PRが全てまとまったあとは、中身を現在のmainと比較し、ズレている場所がないか確認すること。
- コンフリクトを避けること。

## AIが必ず使うツール

次の4つを採用する。Logistoriesの作業を行うAIは必ず使うこと。
いずれかで足りる作業を、独自の方法で代替しないこと。

- Context7: https://context7.com
  採用する。AIエージェント向けに最新のドキュメントを渡す仕組みである。
  設計やコーディング時は必ず使うこと。記憶ではなく現在のドキュメントに
  基づいて判断すること。
- ponytail: https://github.com/DietrichGebert/ponytail
  採用する。AIエージェントに一番怠惰なシニア開発者のように考えさせる
  仕組みである。書かないコードが一番よい。既存の機能、ライブラリ、
  より単純な方法で足りる場合は、独自仕様と独自実装を廃止すること。
- graphify: https://github.com/Graphify-Labs/graphify
  採用する。コードベースを知識グラフに変える仕組みである。
  ゲーム側と仕様書側の関係を調べる時は必ず使うこと。
- Agent Skills: https://platform.claude.com/docs/ja/agents-and-tools/agent-skills/overview
  採用する。Claudeに専門知識を与える再利用可能な仕組みである。
  仕様手順やBabylon.jsドキュメントを読む規則をSkill化し、作業時は
  そのSkillを必ず使うこと。

- google/skills (https://github.com/google/skills) は採用しない。
  Logistoriesの作業では使わないこと。
