# the exam of lesson 6 finished, only the saving failed (one file over GitHub's 100 MB): the same results, kept as they are, the big file in parts
set -e
R=$GITHUB_REPOSITORY;for a in real1 real2 real3 mixed1 mixed2; do gh run download 53277536980 -R $R -n month-$a -D m; done
ls -la m | tee ls.txt
U="https://x-access-token:$GH_TOKEN@github.com/$R.git"
git clone -q --depth 1 --branch child-memory "$U" old && cp m/* old/lessons/ && cd old && for f in $(find lessons -size +95M); do split -b 90M $f $f.part && rm $f; done
rm -rf .git && git init -q -b child-memory && git add -A && git -c user.name=smart-money-bot -c user.email=smart-money-bot@users.noreply.github.com commit -qm "the child's memory: brain, notebook, sealed diary [skip ci] [vercel skip]" && git push -q -f "$U" child-memory 2>/dev/null
cd .. && jq -Rs . ls.txt > look.json
