set -e
pip install -q numpy scipy
git clone -q --depth 1 --branch exp/child https://github.com/ameer90s/smart-money.git ch
mkdir -p book dl && gh run download 53216750075 -R ameer90s/smart-money -p 'book-[0-7]' -D dl && mv dl/*/*.npz book/ && rm -rf dl && ls book | wc -l && free -m | sed -n 2p
python3 -W ignore -u tools/setups.py ch/child3 book
